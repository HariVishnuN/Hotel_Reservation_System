import { Router } from 'express';
import { getDataStore } from '../store/index.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import { calculateHotelOccupancy } from '../services/hotelAnalyticsService.js';
import { computeDynamicPricing } from '../utils/pricing.js';
import { config } from '../config/env.js';
import { createHotelSchema, updateHotelPricingSchema, yieldAutopilotSchema } from '../validators/schemas.js';
import { assertHotelOwnership } from '../utils/ownership.js';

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
    const scope = req.query.scope === 'mine' && req.user ? { ownerId: req.user.id } : {};
    const [hotels, rooms, reservations] = await Promise.all([
      store.listHotels(scope),
      store.listRooms({}),
      store.listReservations({})
    ]);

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

hotelRouter.post('/', authenticate(), requireRole('admin'), async (req, res, next) => {
  try {
    const parsed = createHotelSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid hotel details.', details: parsed.error.flatten() });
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

hotelRouter.patch('/:hotelId/pricing', authenticate(), requireRole('staff', 'admin'), async (req, res, next) => {
  try {
    const parsed = updateHotelPricingSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid pricing rule payload.', details: parsed.error.flatten() });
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
      return res.status(400).json({ error: 'Invalid yield autopilot rules.', details: parsed.error.flatten() });
    }
    if (parsed.data.lowOccupancyThreshold >= parsed.data.highOccupancyThreshold) {
      return res.status(400).json({ error: 'Low occupancy threshold must be below high occupancy threshold.' });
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
