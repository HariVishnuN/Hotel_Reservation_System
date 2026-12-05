import { Router } from 'express';
import { getDataStore } from '../store/index.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import { calculateHotelOccupancy } from '../services/hotelAnalyticsService.js';
import { computeDynamicPricing } from '../utils/pricing.js';
import { config } from '../config/env.js';
import { updateHotelPricingSchema } from '../validators/schemas.js';

export const hotelRouter = Router();

hotelRouter.get('/', async (req, res, next) => {
  try {
    const store = getDataStore();
    const [hotels, rooms, reservations] = await Promise.all([
      store.listHotels(),
      store.listRooms({}),
      store.listReservations({})
    ]);

    const enriched = hotels.map((hotel) => {
      const occupancy = calculateHotelOccupancy({ rooms, reservations, hotelId: hotel.hotelId });
      const pricing = computeDynamicPricing({
        basePricePerNight: 100,
        occupancyRate: occupancy.occupancyRate,
        enabled: config.enableDynamicPricing && hotel.occupancyPricingEnabled
      });
      return {
        ...hotel,
        occupancy,
        dynamicPricingStatus: {
          enabled: config.enableDynamicPricing && hotel.occupancyPricingEnabled,
          factor: pricing.factor,
          label: pricing.label,
          tier: pricing.tier
        }
      };
    });

    res.json({ hotels: enriched });
  } catch (err) {
    next(err);
  }
});

hotelRouter.patch('/:hotelId/pricing', authenticate(), requireRole('staff', 'admin'), async (req, res, next) => {
  try {
    const parsed = updateHotelPricingSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid pricing rule payload.', details: parsed.error.flatten() });
    }
    const store = getDataStore();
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
