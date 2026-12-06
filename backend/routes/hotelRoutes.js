import { Router } from 'express';
import { getDataStore } from '../store/index.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import { calculateHotelOccupancy } from '../services/hotelAnalyticsService.js';
import { computeDynamicPricing } from '../utils/pricing.js';
import { config } from '../config/env.js';
import {
  createHotelSchema,
  updateHotelPricingSchema,
  updateHotelSchema,
  yieldAutopilotSchema
} from '../validators/schemas.js';
import { assertHotelOwnership } from '../utils/ownership.js';
import { sendError } from '../utils/errors.js';

export const hotelRouter = Router();

function enrichHotelsWithOccupancy({ hotels, rooms, reservations }) {
  return hotels.map((hotel) => {
    const occupancy = calculateHotelOccupancy({ rooms, reservations, hotelId: hotel.hotelId });
    const pricing = computeDynamicPricing({
      basePricePerNight: 100,
      occupancyRate: occupancy.occupancyRate,
      enabled: config.enableDynamicPricing && hotel.occupancyPricingEnabled,
      yieldAutopilot: hotel.yieldAutopilot
    });
    return {
      ...hotel,
      occupancy,
      dynamicPricingStatus: {
        enabled: config.enableDynamicPricing && hotel.occupancyPricingEnabled && hotel.yieldAutopilot?.enabled !== false,
        factor: pricing.factor,
        label: pricing.label,
        tier: pricing.tier
      }
    };
  });
}

hotelRouter.get('/', authenticate({ optional: true }), async (req, res, next) => {
  try {
    const store = getDataStore();
    const isMine = req.query.scope === 'mine';
    if (isMine && !req.user) {
      return sendError(res, 401, 'UNAUTHORIZED', 'Authentication required for scoped property listing.');
    }
    const scope = isMine && req.user.role === 'admin' ? { ownerId: req.user.id } : {};
    const [rawHotels, rooms, reservations] = await Promise.all([
      store.listHotels(scope),
      store.listRooms({}),
      store.listReservations({})
    ]);

    const hotels = isMine
      ? rawHotels
      : rawHotels.filter((h) => (h.publishedStatus || 'published') !== 'draft' || (req.user && h.ownerId === req.user.id));

    res.json({ hotels: enrichHotelsWithOccupancy({ hotels, rooms, reservations }) });
  } catch (err) {
    next(err);
  }
});

hotelRouter.get('/mine', authenticate(), requireRole('staff', 'admin'), async (req, res, next) => {
  try {
    const store = getDataStore();
    const filter = req.user.role === 'admin' ? { ownerId: req.user.id } : {};
    const [hotels, rooms, reservations] = await Promise.all([
      store.listHotels(filter),
      store.listRooms({}),
      store.listReservations({})
    ]);
    res.json({ hotels: enrichHotelsWithOccupancy({ hotels, rooms, reservations }) });
  } catch (err) {
    next(err);
  }
});

hotelRouter.post('/:hotelId/view', authenticate({ optional: true }), async (req, res, next) => {
  try {
    const store = getDataStore();
    const hotel = await store.getHotel(req.params.hotelId);
    if (!hotel || ((hotel.publishedStatus || 'published') === 'draft' && req.user?.id !== hotel.ownerId)) {
      return sendError(res, 404, 'HOTEL_NOT_FOUND', `Hotel ${req.params.hotelId} not found.`);
    }
    const event = await store.recordActivityEvent({
      hotelId: hotel.hotelId,
      ownerId: hotel.ownerId,
      roomId: '',
      roomNumber: '',
      guestId: req.user?.id || '',
      guestName: req.user?.fullName || 'Guest Explorer',
      guestEmail: '',
      eventType: 'HOTEL_VIEWED',
      summary: `Viewed property ${hotel.name} (${hotel.city})`
    });
    return res.status(201).json({ recorded: true, event });
  } catch (err) {
    return next(err);
  }
});

hotelRouter.post('/', authenticate(), requireRole('admin'), async (req, res, next) => {
  try {
    const parsed = createHotelSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, 400, 'INVALID_HOTEL_DATA', 'Invalid hotel details.', parsed.error.flatten());
    }
    const store = getDataStore();
    const created = await store.createHotel(parsed.data, req.user);
    await store.appendAuditLog({
      actorId: req.user.id,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: 'HOTEL_CREATED',
      entityType: 'hotel',
      entityId: created.hotelId,
      hotelId: created.hotelId,
      metadata: { name: created.name, city: created.city, stayCategory: created.stayCategory },
      ipAddress: req.ip
    });
    return res.status(201).json({ hotel: created });
  } catch (err) {
    return next(err);
  }
});

hotelRouter.patch('/:hotelId', authenticate(), requireRole('admin'), async (req, res, next) => {
  try {
    const parsed = updateHotelSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, 400, 'INVALID_HOTEL_UPDATE', 'Invalid hotel update payload.', parsed.error.flatten());
    }
    const store = getDataStore();
    await assertHotelOwnership(store, req.user, req.params.hotelId);
    const updated = await store.updateHotel(req.params.hotelId, parsed.data);
    await store.appendAuditLog({
      actorId: req.user.id,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: 'HOTEL_UPDATED',
      entityType: 'hotel',
      entityId: updated.hotelId,
      hotelId: updated.hotelId,
      metadata: parsed.data,
      ipAddress: req.ip
    });
    return res.json({ hotel: updated });
  } catch (err) {
    return next(err);
  }
});

hotelRouter.delete('/:hotelId', authenticate(), requireRole('admin'), async (req, res, next) => {
  try {
    const store = getDataStore();
    await assertHotelOwnership(store, req.user, req.params.hotelId);
    const deleted = await store.deleteHotel(req.params.hotelId);
    await store.appendAuditLog({
      actorId: req.user.id,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: 'HOTEL_DELETED',
      entityType: 'hotel',
      entityId: deleted.hotelId,
      hotelId: deleted.hotelId,
      metadata: { name: deleted.name },
      ipAddress: req.ip
    });
    return res.json({ deleted });
  } catch (err) {
    return next(err);
  }
});

hotelRouter.patch('/:hotelId/pricing', authenticate(), requireRole('staff', 'admin'), async (req, res, next) => {
  try {
    const parsed = updateHotelPricingSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, 400, 'INVALID_PRICING_RULE', 'Invalid pricing rule payload.', parsed.error.flatten());
    }
    const store = getDataStore();
    await assertHotelOwnership(store, req.user, req.params.hotelId);
    const updated = await store.updateHotelPricing(req.params.hotelId, parsed.data.occupancyPricingEnabled);
    await store.appendAuditLog({
      actorId: req.user.id,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: 'HOTEL_DYNAMIC_PRICING_TOGGLED',
      entityType: 'hotel',
      entityId: req.params.hotelId,
      hotelId: req.params.hotelId,
      metadata: { occupancyPricingEnabled: updated.occupancyPricingEnabled },
      ipAddress: req.ip
    });
    return res.json({ hotel: updated });
  } catch (err) {
    return next(err);
  }
});

hotelRouter.post('/:hotelId/yield-autopilot', authenticate(), requireRole('staff', 'admin'), async (req, res, next) => {
  try {
    const parsed = yieldAutopilotSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, 400, 'INVALID_YIELD_RULES', 'Invalid yield autopilot rules.', parsed.error.flatten());
    }
    if (parsed.data.lowOccupancyThreshold >= parsed.data.highOccupancyThreshold) {
      return sendError(res, 400, 'INVALID_YIELD_THRESHOLDS', 'Low occupancy threshold must be below high occupancy threshold.');
    }
    if (
      parsed.data.minPriceGuard &&
      parsed.data.maxPriceGuard &&
      parsed.data.minPriceGuard > parsed.data.maxPriceGuard
    ) {
      return sendError(res, 400, 'INVALID_PRICE_GUARDS', 'Minimum price guard cannot exceed maximum price guard.');
    }
    const store = getDataStore();
    await assertHotelOwnership(store, req.user, req.params.hotelId);
    const updated = await store.updateYieldAutopilot(req.params.hotelId, parsed.data);
    await store.appendAuditLog({
      actorId: req.user.id,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: 'YIELD_AUTOPILOT_CONFIGURED',
      entityType: 'hotel',
      entityId: req.params.hotelId,
      hotelId: req.params.hotelId,
      metadata: updated.yieldAutopilot,
      ipAddress: req.ip
    });
    return res.json({ hotel: updated, yieldAutopilot: updated.yieldAutopilot });
  } catch (err) {
    return next(err);
  }
});
