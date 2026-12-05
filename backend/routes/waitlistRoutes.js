import crypto from 'node:crypto';
import { Router } from 'express';
import { getDataStore } from '../store/index.js';
import { authenticate } from '../middleware/auth.js';
import { calculateNights } from '../utils/dates.js';
import { waitlistCreateSchema } from '../validators/schemas.js';

export const waitlistRouter = Router();

waitlistRouter.get('/', authenticate(), async (req, res, next) => {
  try {
    const store = getDataStore();
    const filters = {
      hotelId: typeof req.query.hotelId === 'string' ? req.query.hotelId : 'ALL'
    };
    if (req.user.role === 'guest') {
      filters.userId = req.user.id;
      filters.guestEmail = req.user.email;
    }
    const entries = await store.listWaitlist(filters);
    return res.json({ waitlist: entries });
  } catch (err) {
    return next(err);
  }
});

waitlistRouter.post('/', authenticate(), async (req, res, next) => {
  try {
    const parsed = waitlistCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid waitlist payload.', details: parsed.error.flatten() });
    }
    const input = parsed.data;
    if (calculateNights(input.checkInDate, input.checkOutDate) <= 0) {
      return res.status(400).json({ error: 'checkOutDate must be after checkInDate.' });
    }

    const store = getDataStore();
    const hotel = await store.getHotel(input.hotelId);
    if (!hotel) {
      return res.status(404).json({ error: `Hotel ${input.hotelId} not found.` });
    }

    const waitlistId = `WL-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const entry = await store.createWaitlistEntry({
      waitlistId,
      hotelId: input.hotelId,
      roomId: input.roomId || null,
      roomType: input.roomType || null,
      userId: req.user.id,
      guestName: req.user.fullName,
      guestEmail: req.user.email,
      checkInDate: input.checkInDate,
      checkOutDate: input.checkOutDate
    });

    await store.appendAuditLog({
      actorId: req.user.id,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: 'WAITLIST_JOINED',
      entityType: 'waitlist',
      entityId: entry.waitlistId,
      hotelId: entry.hotelId,
      metadata: {
        roomId: entry.roomId,
        roomType: entry.roomType,
        checkInDate: entry.checkInDate,
        checkOutDate: entry.checkOutDate
      },
      ipAddress: req.ip
    });

    return res.status(201).json({ entry });
  } catch (err) {
    return next(err);
  }
});

waitlistRouter.delete('/:waitlistId', authenticate(), async (req, res, next) => {
  try {
    const store = getDataStore();
    const cancelled = await store.cancelWaitlistEntry(req.params.waitlistId, req.user);
    return res.json({ entry: cancelled });
  } catch (err) {
    return next(err);
  }
});
