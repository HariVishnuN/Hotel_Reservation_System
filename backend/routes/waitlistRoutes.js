import crypto from 'node:crypto';
import { Router } from 'express';
import { config } from '../config/env.js';
import { getDataStore } from '../store/index.js';
import { authenticate } from '../middleware/auth.js';
import { calculateNights, datesOverlap } from '../utils/dates.js';
import { buildStayPriceBreakdown, computeDynamicPricing } from '../utils/pricing.js';
import { buildExpressCheckIn } from '../utils/expressPass.js';
import { calculateHotelOccupancy } from '../services/hotelAnalyticsService.js';
import { assertHotelOwnership, resolveAdminHotelScope } from '../utils/ownership.js';
import { sendError } from '../utils/errors.js';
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
    } else if (req.user.role === 'admin') {
      const scopeInfo = await resolveAdminHotelScope(store, req.user, filters.hotelId);
      filters.hotelIds = scopeInfo.hotelIds;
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
      return sendError(res, 400, 'INVALID_WAITLIST_PAYLOAD', 'Invalid waitlist payload.', parsed.error.flatten());
    }
    const input = parsed.data;
    if (calculateNights(input.checkInDate, input.checkOutDate) <= 0) {
      return sendError(res, 400, 'INVALID_DATE_RANGE', 'checkOutDate must be after checkInDate.');
    }

    const store = getDataStore();
    const hotel = await store.getHotel(input.hotelId);
    if (!hotel || ((hotel.publishedStatus || 'published') === 'draft' && hotel.ownerId !== req.user.id)) {
      return sendError(res, 404, 'HOTEL_NOT_FOUND', `Hotel ${input.hotelId} not found.`);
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

    await store.recordActivityEvent?.({
      hotelId: entry.hotelId,
      ownerId: hotel.ownerId,
      roomId: entry.roomId || '',
      roomNumber: entry.roomId || entry.roomType || '',
      guestId: req.user.id,
      guestName: entry.guestName,
      guestEmail: entry.guestEmail,
      eventType: 'WAITLIST_JOINED',
      summary: `Joined waitlist for ${entry.roomId || entry.roomType || 'Any room'} (${entry.checkInDate} → ${entry.checkOutDate})`
    }).catch(() => {});

    return res.status(201).json({ entry });
  } catch (err) {
    return next(err);
  }
});

waitlistRouter.post('/:waitlistId/claim', authenticate(), async (req, res, next) => {
  try {
    const store = getDataStore();
    const entry = await store.getWaitlistEntry(req.params.waitlistId);
    if (!entry) {
      return sendError(res, 404, 'WAITLIST_NOT_FOUND', `Waitlist entry ${req.params.waitlistId} not found.`);
    }
    if (req.user.role === 'guest' && entry.userId !== req.user.id && entry.guestEmail !== req.user.email) {
      return sendError(res, 403, 'FORBIDDEN', 'You can only claim your own waitlist promotion.');
    }
    if (entry.status !== 'promoted' && entry.status !== 'Notified') {
      return sendError(res, 409, 'INVALID_WAITLIST_STATE', `Waitlist entry is ${entry.status} and cannot be claimed.`);
    }
    if (entry.holdExpiresAt && Date.now() > Date.parse(entry.holdExpiresAt)) {
      return sendError(res, 410, 'HOLD_EXPIRED', 'Priority 15-minute waitlist hold has expired.');
    }

    const [hotel, allRooms, existingReservations] = await Promise.all([
      store.getHotel(entry.hotelId),
      store.listRooms({ hotelId: entry.hotelId }),
      store.listReservations({ hotelId: entry.hotelId })
    ]);
    if (!hotel) {
      return sendError(res, 404, 'HOTEL_NOT_FOUND', `Hotel ${entry.hotelId} not found.`);
    }

    const targetRoomId = entry.roomId || entry.notificationPayload?.promotedRoomId || null;
    const room = targetRoomId
      ? allRooms.find((r) => r.roomId === targetRoomId)
      : allRooms.find((r) => {
          if (entry.roomType && r.roomType !== entry.roomType) return false;
          if (r.roomStatus === 'Maintenance') return false;
          return !existingReservations.some(
            (resv) =>
              resv.roomId === r.roomId &&
              (resv.bookingStatus === 'Confirmed' || resv.bookingStatus === 'CheckedIn') &&
              datesOverlap(entry.checkInDate, entry.checkOutDate, resv.checkInDate, resv.checkOutDate)
          );
        });

    if (!room) {
      return sendError(res, 409, 'NO_MATCHING_ROOM_FREE', 'No matching room is currently free for the promoted dates.');
    }

    const nights = Math.max(1, calculateNights(entry.checkInDate, entry.checkOutDate));
    const occupancy = calculateHotelOccupancy({
      rooms: allRooms,
      reservations: existingReservations,
      hotelId: entry.hotelId,
      checkIn: entry.checkInDate,
      checkOut: entry.checkOutDate
    });
    const baseRate = room.pricesPerNight ?? room.pricePerNight;
    const pricing = computeDynamicPricing({
      basePricePerNight: baseRate,
      occupancyRate: occupancy.occupancyRate,
      enabled: config.enableDynamicPricing && hotel.occupancyPricingEnabled,
      yieldAutopilot: hotel.yieldAutopilot
    });
    const breakdown = buildStayPriceBreakdown({
      basePricePerNight: baseRate,
      effectivePricePerNight: pricing.effectivePricePerNight,
      dynamicPricingFactor: pricing.factor,
      dynamicPricingLabel: pricing.label,
      nights,
      taxRate: hotel.taxRate
    });

    const reservationId = `RES-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const created = await store.createReservationAtomic({
      reservationId,
      hotelId: entry.hotelId,
      roomId: room.roomId,
      roomType: room.roomType,
      userId: req.user.id,
      guestName: entry.guestName || req.user.fullName,
      guestEmail: req.user.email,
      guestsCount: Math.min(2, room.roomCapacity || 1),
      checkInDate: entry.checkInDate,
      checkOutDate: entry.checkOutDate,
      nights: breakdown.nights,
      basePricePerNight: breakdown.basePricePerNight,
      effectivePricePerNight: breakdown.effectivePricePerNight,
      dynamicPricingFactor: breakdown.dynamicPricingFactor,
      dynamicPricingLabel: breakdown.dynamicPricingLabel,
      roomSubtotal: breakdown.roomSubtotal,
      taxesAndFees: breakdown.taxesAndFees,
      totalAmount: breakdown.totalAmount,
      specialRequests: `Claimed from priority waitlist ${entry.waitlistId}`
    });

    const fulfilled = await store.markWaitlistFulfilled(entry.waitlistId, created.reservationId);
    await store.appendAuditLog({
      actorId: req.user.id,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: 'WAITLIST_CLAIMED',
      entityType: 'waitlist',
      entityId: entry.waitlistId,
      hotelId: entry.hotelId,
      metadata: { reservationId: created.reservationId, roomId: created.roomId },
      ipAddress: req.ip
    });

    await store.recordActivityEvent?.({
      hotelId: entry.hotelId,
      ownerId: hotel.ownerId,
      roomId: created.roomId,
      roomNumber: created.roomId,
      guestId: req.user.id,
      guestName: created.guestName,
      guestEmail: created.guestEmail,
      eventType: 'WAITLIST_CLAIMED',
      summary: `Claimed waitlist promotion for ${created.roomId} (${created.reservationId})`,
      amount: created.totalAmount
    }).catch(() => {});

    return res.status(201).json({
      message: `Claimed promoted room ${created.roomId} with reservation ${created.reservationId}.`,
      reservation: {
        ...created,
        hotelName: hotel.name,
        hotelCity: hotel.city,
        expressCheckIn: buildExpressCheckIn(created, room)
      },
      itemizedBreakdown: breakdown,
      waitlistEntry: fulfilled
    });
  } catch (err) {
    return next(err);
  }
});

waitlistRouter.delete('/:waitlistId', authenticate(), async (req, res, next) => {
  try {
    const store = getDataStore();
    if (req.user.role === 'admin') {
      const existing = await store.getWaitlistEntry(req.params.waitlistId);
      if (existing) {
        await assertHotelOwnership(store, req.user, existing.hotelId);
      }
    }
    const cancelled = await store.cancelWaitlistEntry(req.params.waitlistId, req.user);
    return res.json({ entry: cancelled });
  } catch (err) {
    return next(err);
  }
});
