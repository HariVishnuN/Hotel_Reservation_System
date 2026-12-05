import crypto from 'node:crypto';
import { Router } from 'express';
import { getDataStore } from '../store/index.js';
import { config } from '../config/env.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import { createRateLimiter } from '../middleware/rateLimiter.js';
import { calculateNights } from '../utils/dates.js';
import { buildStayPriceBreakdown, computeDynamicPricing } from '../utils/pricing.js';
import { calculateHotelOccupancy } from '../services/hotelAnalyticsService.js';
import { createReservationSchema, updateReservationDatesSchema } from '../validators/schemas.js';

export const reservationRouter = Router();

const bookingLimiter = createRateLimiter({
  keyPrefix: 'booking',
  maxRequests: config.rateLimit.bookingMaxRequests,
  windowMs: config.rateLimit.windowMs
});

function buildReservationId() {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const randPart = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `RES-${datePart}-${randPart}`;
}

reservationRouter.get('/', authenticate(), async (req, res, next) => {
  try {
    const store = getDataStore();
    const { hotelId, bookingStatus } = req.query;

    const filters = {
      hotelId: typeof hotelId === 'string' ? hotelId : 'ALL',
      bookingStatus: typeof bookingStatus === 'string' ? bookingStatus : 'ALL'
    };

    if (req.user.role === 'guest') {
      filters.userId = req.user.id;
      filters.guestEmail = req.user.email;
    }

    const [reservations, hotels] = await Promise.all([
      store.listReservations(filters),
      store.listHotels()
    ]);

    const hotelMap = new Map(hotels.map((h) => [h.hotelId, h]));
    const enriched = reservations.map((item) => ({
      ...item,
      hotelName: hotelMap.get(item.hotelId)?.name || item.hotelId,
      hotelCity: hotelMap.get(item.hotelId)?.city || ''
    }));

    return res.json({ reservations: enriched });
  } catch (err) {
    return next(err);
  }
});

reservationRouter.post('/', authenticate(), bookingLimiter, async (req, res, next) => {
  try {
    const parsed = createReservationSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid reservation request.', details: parsed.error.flatten() });
    }

    const input = parsed.data;
    const nights = calculateNights(input.checkInDate, input.checkOutDate);
    if (nights <= 0) {
      return res.status(400).json({ error: 'checkOutDate must be after checkInDate.' });
    }
    if (nights > 60) {
      return res.status(400).json({ error: 'Maximum reservation length is 60 nights.' });
    }

    const store = getDataStore();
    const [hotel, room, allRooms, existingReservations] = await Promise.all([
      store.getHotel(input.hotelId),
      store.getRoom(input.hotelId, input.roomId),
      store.listRooms({ hotelId: input.hotelId }),
      store.listReservations({ hotelId: input.hotelId })
    ]);

    if (!hotel) {
      return res.status(404).json({ error: `Hotel ${input.hotelId} not found.` });
    }
    if (!room) {
      return res.status(404).json({ error: `Room ${input.roomId} not found at ${input.hotelId}.` });
    }

    const occupancy = calculateHotelOccupancy({
      rooms: allRooms,
      reservations: existingReservations,
      hotelId: input.hotelId,
      checkIn: input.checkInDate,
      checkOut: input.checkOutDate
    });

    const baseRate = room.pricesPerNight ?? room.pricePerNight;
    const pricing = computeDynamicPricing({
      basePricePerNight: baseRate,
      occupancyRate: occupancy.occupancyRate,
      enabled: config.enableDynamicPricing && hotel.occupancyPricingEnabled
    });

    const breakdown = buildStayPriceBreakdown({
      basePricePerNight: baseRate,
      effectivePricePerNight: pricing.effectivePricePerNight,
      dynamicPricingFactor: pricing.factor,
      dynamicPricingLabel: pricing.label,
      nights,
      taxRate: hotel.taxRate
    });

    const reservationId = buildReservationId();
    const created = await store.createReservationAtomic({
      reservationId,
      hotelId: input.hotelId,
      roomId: room.roomId,
      roomType: room.roomType,
      userId: req.user.id,
      guestName: input.guestName || req.user.fullName,
      guestEmail: req.user.email,
      guestsCount: input.guestsCount,
      checkInDate: input.checkInDate,
      checkOutDate: input.checkOutDate,
      nights: breakdown.nights,
      basePricePerNight: breakdown.basePricePerNight,
      effectivePricePerNight: breakdown.effectivePricePerNight,
      dynamicPricingFactor: breakdown.dynamicPricingFactor,
      dynamicPricingLabel: breakdown.dynamicPricingLabel,
      roomSubtotal: breakdown.roomSubtotal,
      taxesAndFees: breakdown.taxesAndFees,
      totalAmount: breakdown.totalAmount,
      specialRequests: input.specialRequests || ''
    });

    await store.appendAuditLog({
      actorId: req.user.id,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: 'RESERVATION_CREATED',
      entityType: 'reservation',
      entityId: created.reservationId,
      hotelId: created.hotelId,
      metadata: {
        roomId: created.roomId,
        checkInDate: created.checkInDate,
        checkOutDate: created.checkOutDate,
        totalAmount: created.totalAmount
      },
      ipAddress: req.ip
    });

    return res.status(201).json({
      message: 'Reservation confirmed atomically.',
      reservation: {
        ...created,
        hotelName: hotel.name,
        hotelCity: hotel.city
      },
      itemizedBreakdown: breakdown
    });
  } catch (err) {
    return next(err);
  }
});

reservationRouter.patch('/:reservationId/dates', authenticate(), async (req, res, next) => {
  try {
    const parsed = updateReservationDatesSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid date modification payload.', details: parsed.error.flatten() });
    }

    const input = parsed.data;
    const nights = calculateNights(input.checkInDate, input.checkOutDate);
    if (nights <= 0) {
      return res.status(400).json({ error: 'checkOutDate must be after checkInDate.' });
    }
    if (nights > 60) {
      return res.status(400).json({ error: 'Maximum reservation length is 60 nights.' });
    }

    const store = getDataStore();
    const existing = await store.getReservation(req.params.reservationId);
    if (!existing) {
      return res.status(404).json({ error: `Reservation ${req.params.reservationId} not found.` });
    }
    if (req.user.role === 'guest' && existing.userId !== req.user.id && existing.guestEmail !== req.user.email) {
      return res.status(403).json({ error: 'You can only modify your own reservations.' });
    }

    const [hotel, room, allRooms, existingReservations] = await Promise.all([
      store.getHotel(existing.hotelId),
      store.getRoom(existing.hotelId, existing.roomId),
      store.listRooms({ hotelId: existing.hotelId }),
      store.listReservations({ hotelId: existing.hotelId })
    ]);

    if (!hotel || !room) {
      return res.status(404).json({ error: 'Property or room inventory record not found.' });
    }

    const occupancy = calculateHotelOccupancy({
      rooms: allRooms,
      reservations: existingReservations.filter((r) => r.reservationId !== existing.reservationId),
      hotelId: existing.hotelId,
      checkIn: input.checkInDate,
      checkOut: input.checkOutDate
    });

    const baseRate = room.pricesPerNight ?? room.pricePerNight;
    const pricing = computeDynamicPricing({
      basePricePerNight: baseRate,
      occupancyRate: occupancy.occupancyRate,
      enabled: config.enableDynamicPricing && hotel.occupancyPricingEnabled
    });

    const breakdown = buildStayPriceBreakdown({
      basePricePerNight: baseRate,
      effectivePricePerNight: pricing.effectivePricePerNight,
      dynamicPricingFactor: pricing.factor,
      dynamicPricingLabel: pricing.label,
      nights,
      taxRate: hotel.taxRate
    });

    const updated = await store.updateReservationDatesAtomic(req.params.reservationId, {
      checkInDate: input.checkInDate,
      checkOutDate: input.checkOutDate,
      guestsCount: input.guestsCount || existing.guestsCount,
      nights: breakdown.nights,
      effectivePricePerNight: breakdown.effectivePricePerNight,
      dynamicPricingFactor: breakdown.dynamicPricingFactor,
      dynamicPricingLabel: breakdown.dynamicPricingLabel,
      roomSubtotal: breakdown.roomSubtotal,
      taxesAndFees: breakdown.taxesAndFees,
      totalAmount: breakdown.totalAmount
    });

    await store.appendAuditLog({
      actorId: req.user.id,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: 'RESERVATION_DATES_MODIFIED',
      entityType: 'reservation',
      entityId: updated.reservationId,
      hotelId: updated.hotelId,
      metadata: {
        previousDates: `${existing.checkInDate} -> ${existing.checkOutDate}`,
        newDates: `${updated.checkInDate} -> ${updated.checkOutDate}`,
        totalAmount: updated.totalAmount
      },
      ipAddress: req.ip
    });

    return res.json({
      reservation: {
        ...updated,
        hotelName: hotel.name,
        hotelCity: hotel.city
      },
      itemizedBreakdown: breakdown
    });
  } catch (err) {
    return next(err);
  }
});

reservationRouter.patch('/:reservationId/cancel', authenticate(), async (req, res, next) => {
  try {
    const store = getDataStore();
    const existing = await store.getReservation(req.params.reservationId);
    if (!existing) {
      return res.status(404).json({ error: `Reservation ${req.params.reservationId} not found.` });
    }
    if (req.user.role === 'guest' && existing.userId !== req.user.id && existing.guestEmail !== req.user.email) {
      return res.status(403).json({ error: 'You can only cancel your own reservations.' });
    }

    const result = await store.updateReservationStatus(req.params.reservationId, 'Cancelled');
    await store.appendAuditLog({
      actorId: req.user.id,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: 'RESERVATION_CANCELLED',
      entityType: 'reservation',
      entityId: existing.reservationId,
      hotelId: existing.hotelId,
      metadata: {
        roomId: existing.roomId,
        waitlistNotifiedCount: result.notifiedWaitlist.length
      },
      ipAddress: req.ip
    });

    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

reservationRouter.patch('/:reservationId/check-in', authenticate(), requireRole('staff', 'admin'), async (req, res, next) => {
  try {
    const store = getDataStore();
    const result = await store.updateReservationStatus(req.params.reservationId, 'CheckedIn');
    await store.appendAuditLog({
      actorId: req.user.id,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: 'RESERVATION_CHECKED_IN',
      entityType: 'reservation',
      entityId: result.reservation.reservationId,
      hotelId: result.reservation.hotelId,
      metadata: { roomId: result.reservation.roomId },
      ipAddress: req.ip
    });
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

reservationRouter.patch('/:reservationId/check-out', authenticate(), requireRole('staff', 'admin'), async (req, res, next) => {
  try {
    const store = getDataStore();
    const result = await store.updateReservationStatus(req.params.reservationId, 'CheckedOut');
    await store.appendAuditLog({
      actorId: req.user.id,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: 'RESERVATION_CHECKED_OUT',
      entityType: 'reservation',
      entityId: result.reservation.reservationId,
      hotelId: result.reservation.hotelId,
      metadata: {
        roomId: result.reservation.roomId,
        waitlistNotifiedCount: result.notifiedWaitlist.length
      },
      ipAddress: req.ip
    });
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});
