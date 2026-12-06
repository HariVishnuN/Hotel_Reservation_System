import crypto from 'node:crypto';
import { Router } from 'express';
import { getDataStore } from '../store/index.js';
import { config } from '../config/env.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import { createRateLimiter } from '../middleware/rateLimiter.js';
import { calculateNights } from '../utils/dates.js';
import { buildStayPriceBreakdown, computeDynamicPricing } from '../utils/pricing.js';
import { calculateHotelOccupancy } from '../services/hotelAnalyticsService.js';
import { buildExpressCheckIn, verifyExpressPassToken } from '../utils/expressPass.js';
import { assertHotelOwnership, resolveAdminHotelScope } from '../utils/ownership.js';
import { sendError } from '../utils/errors.js';
import {
  createReservationSchema,
  expressCheckInSchema,
  stressTestReservationSchema,
  updateReservationDatesSchema
} from '../validators/schemas.js';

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
    } else if (req.user.role === 'admin') {
      const scopeInfo = await resolveAdminHotelScope(store, req.user, filters.hotelId);
      filters.hotelIds = scopeInfo.hotelIds;
    }

    const [reservations, hotels, rooms] = await Promise.all([
      store.listReservations(filters),
      store.listHotels(),
      store.listRooms({})
    ]);

    const hotelMap = new Map(hotels.map((h) => [h.hotelId, h]));
    const roomMap = new Map(rooms.map((r) => [`${r.hotelId}:${r.roomId}`, r]));
    const enriched = reservations.map((item) => {
      const room = roomMap.get(`${item.hotelId}:${item.roomId}`) || null;
      return {
        ...item,
        hotelName: hotelMap.get(item.hotelId)?.name || item.hotelId,
        hotelCity: hotelMap.get(item.hotelId)?.city || '',
        expressCheckIn: buildExpressCheckIn(item, room)
      };
    });

    return res.json({ reservations: enriched });
  } catch (err) {
    return next(err);
  }
});

reservationRouter.post('/stress-test', authenticate(), async (req, res, next) => {
  try {
    const parsed = stressTestReservationSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, 400, 'INVALID_STRESS_TEST', 'Invalid stress-test payload.', parsed.error.flatten());
    }

    const input = parsed.data;
    const checkIn = input.checkIn || input.checkInDate;
    const checkOut = input.checkOut || input.checkOutDate;
    if (!checkIn || !checkOut) {
      return sendError(res, 400, 'INVALID_DATE_RANGE', 'Both checkIn and checkOut dates are required.');
    }
    const nights = calculateNights(checkIn, checkOut);
    if (nights <= 0 || nights > 60) {
      return sendError(res, 400, 'INVALID_DATE_RANGE', 'checkOut must be 1 to 60 nights after checkIn.');
    }

    const store = getDataStore();
    let room = null;
    if (input.hotelId) {
      room = await store.getRoom(input.hotelId, input.roomId.toUpperCase());
    } else {
      const allRooms = await store.listRooms({});
      room = allRooms.find((r) => r.roomId.toUpperCase() === input.roomId.toUpperCase()) || null;
    }

    if (!room) {
      return sendError(res, 404, 'ROOM_NOT_FOUND', `Room ${input.roomId} not found.`);
    }

    const [hotel, allRooms, existingReservations] = await Promise.all([
      store.getHotel(room.hotelId),
      store.listRooms({ hotelId: room.hotelId }),
      store.listReservations({ hotelId: room.hotelId })
    ]);

    if (!hotel) {
      return sendError(res, 404, 'HOTEL_NOT_FOUND', `Hotel ${room.hotelId} not found.`);
    }

    const initialRoomStatus = room.roomStatus;
    const occupancy = calculateHotelOccupancy({
      rooms: allRooms,
      reservations: existingReservations,
      hotelId: room.hotelId,
      checkIn,
      checkOut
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

    const isUuidUser = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(req.user.id || ''));
    const safeUserId = config.resolvedMode === 'cloud' ? (isUuidUser ? req.user.id : null) : req.user.id;
    const concurrency = Math.min(15, Math.max(2, Number(input.concurrency || 10)));
    const suiteStart = performance.now();

    const threadPromises = Array.from({ length: concurrency }, async (_, index) => {
      const threadNumber = index + 1;
      const syntheticGuestId = `stress-bot-${threadNumber}`;
      const reservationId = `RES-STRESS-${crypto.randomBytes(3).toString('hex').toUpperCase()}-${threadNumber}`;
      const startedAt = performance.now();
      let lockWaitMs = 0;
      try {
        const created = await store.createReservationAtomic(
          {
            reservationId,
            hotelId: room.hotelId,
            roomId: room.roomId,
            roomType: room.roomType,
            userId: config.resolvedMode === 'cloud' ? safeUserId : syntheticGuestId,
            guestName: `Concurrency Bot ${threadNumber}`,
            guestEmail: `${syntheticGuestId}@arena.aetherstay.cloud`,
            guestsCount: Math.min(2, room.roomCapacity || 1),
            checkInDate: checkIn,
            checkOutDate: checkOut,
            nights: breakdown.nights,
            basePricePerNight: breakdown.basePricePerNight,
            effectivePricePerNight: breakdown.effectivePricePerNight,
            dynamicPricingFactor: breakdown.dynamicPricingFactor,
            dynamicPricingLabel: breakdown.dynamicPricingLabel,
            roomSubtotal: breakdown.roomSubtotal,
            taxesAndFees: breakdown.taxesAndFees,
            totalAmount: breakdown.totalAmount,
            specialRequests: `STRESS_ARENA:${syntheticGuestId}`
          },
          {
            onLockAcquired(ms) {
              lockWaitMs = ms;
            }
          }
        );
        return {
          threadId: threadNumber,
          syntheticGuestId,
          statusCode: 201,
          outcome: 'CONFIRMED',
          code: 'RESERVATION_CONFIRMED',
          message: 'Acquired mutex lock first and committed reservation.',
          lockWaitMs,
          totalLatencyMs: Number((performance.now() - startedAt).toFixed(2)),
          reservationId: created.reservationId
        };
      } catch (err) {
        return {
          threadId: threadNumber,
          syntheticGuestId,
          statusCode: err.statusCode || 500,
          outcome: err.statusCode === 409 ? 'CONFLICT' : 'FAILED',
          code: err.code || 'CONCURRENCY_BLOCKED',
          message: err.message,
          lockWaitMs,
          totalLatencyMs: Number((performance.now() - startedAt).toFixed(2)),
          reservationId: null
        };
      }
    });

    const settled = await Promise.allSettled(threadPromises);
    const threads = settled.map((item, idx) =>
      item.status === 'fulfilled'
        ? item.value
        : {
            threadId: idx + 1,
            syntheticGuestId: `stress-bot-${idx + 1}`,
            statusCode: 500,
            outcome: 'FAILED',
            code: 'UNEXPECTED_ERROR',
            message: item.reason?.message || 'Unknown error',
            lockWaitMs: 0,
            totalLatencyMs: 0,
            reservationId: null
          }
    );

    const createdIds = threads.filter((t) => t.statusCode === 201 && t.reservationId).map((t) => t.reservationId);
    for (const tempId of createdIds) {
      await store.deleteSyntheticReservation(tempId, initialRoomStatus);
    }

    const totalDurationMs = Number((performance.now() - suiteStart).toFixed(2));
    const confirmedCount = threads.filter((t) => t.statusCode === 201).length;
    const blockedCount = threads.filter((t) => t.statusCode === 409).length;

    await store.appendAuditLog({
      actorId: req.user.id,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: 'CONCURRENCY_STRESS_TEST',
      entityType: 'room',
      entityId: room.roomId,
      hotelId: room.hotelId,
      metadata: {
        concurrency,
        confirmedCount,
        blockedCount,
        totalDurationMs,
        cleanedUpCount: createdIds.length
      },
      ipAddress: req.ip
    });

    return res.json({
      hotelId: room.hotelId,
      hotelName: hotel.name,
      roomId: room.roomId,
      roomType: room.roomType,
      checkIn,
      checkOut,
      concurrency,
      confirmedCount,
      blockedCount,
      totalDurationMs,
      cleanedUp: true,
      threads
    });
  } catch (err) {
    return next(err);
  }
});

reservationRouter.post('/', authenticate(), bookingLimiter, async (req, res, next) => {
  try {
    const parsed = createReservationSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, 400, 'INVALID_RESERVATION', 'Invalid reservation request.', parsed.error.flatten());
    }

    const input = parsed.data;
    const idempotencyKey = (req.get('Idempotency-Key') || input.idempotencyKey || '').trim() || undefined;
    const nights = calculateNights(input.checkInDate, input.checkOutDate);
    if (nights <= 0) {
      return sendError(res, 400, 'INVALID_DATE_RANGE', 'checkOutDate must be after checkInDate.');
    }
    if (nights > 60) {
      return sendError(res, 400, 'MAX_NIGHTS_EXCEEDED', 'Maximum reservation length is 60 nights.');
    }

    const store = getDataStore();
    const [hotel, room, allRooms, existingReservations] = await Promise.all([
      store.getHotel(input.hotelId),
      store.getRoom(input.hotelId, input.roomId),
      store.listRooms({ hotelId: input.hotelId }),
      store.listReservations({ hotelId: input.hotelId })
    ]);

    if (!hotel || ((hotel.publishedStatus || 'published') === 'draft' && hotel.ownerId !== req.user.id)) {
      return sendError(res, 404, 'HOTEL_NOT_FOUND', `Hotel ${input.hotelId} not found.`);
    }
    if (!room) {
      return sendError(res, 404, 'ROOM_NOT_FOUND', `Room ${input.roomId} not found at ${input.hotelId}.`);
    }
    if (room.roomStatus === 'Maintenance') {
      return sendError(res, 409, 'ROOM_UNDER_MAINTENANCE', `Room ${room.roomId} is currently under Maintenance.`);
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
      specialRequests: input.specialRequests || '',
      ...(idempotencyKey ? { idempotencyKey } : {})
    });

    if (created.idempotentReplay) {
      return res.status(200).json({
        idempotent: true,
        message: 'Reservation already confirmed for this request key.',
        reservation: {
          ...created,
          hotelName: hotel.name,
          hotelCity: hotel.city,
          expressCheckIn: buildExpressCheckIn(created, room)
        },
        itemizedBreakdown: breakdown
      });
    }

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

    await store.recordActivityEvent?.({
      hotelId: created.hotelId,
      ownerId: hotel.ownerId,
      roomId: created.roomId,
      roomNumber: created.roomId,
      guestId: req.user.id,
      guestName: created.guestName,
      guestEmail: '',
      eventType: 'BOOKING_CREATED',
      summary: `Booked ${created.roomType} ${created.roomId} · ${created.nights}n (${created.checkInDate} → ${created.checkOutDate})`,
      amount: created.totalAmount
    }).catch(() => {});

    return res.status(201).json({
      message: 'Reservation confirmed atomically.',
      reservation: {
        ...created,
        hotelName: hotel.name,
        hotelCity: hotel.city,
        expressCheckIn: buildExpressCheckIn(created, room)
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
      return sendError(res, 400, 'INVALID_DATES_PAYLOAD', 'Invalid date modification payload.', parsed.error.flatten());
    }

    const input = parsed.data;
    const nights = calculateNights(input.checkInDate, input.checkOutDate);
    if (nights <= 0) {
      return sendError(res, 400, 'INVALID_DATE_RANGE', 'checkOutDate must be after checkInDate.');
    }
    if (nights > 60) {
      return sendError(res, 400, 'MAX_NIGHTS_EXCEEDED', 'Maximum reservation length is 60 nights.');
    }

    const store = getDataStore();
    const existing = await store.getReservation(req.params.reservationId);
    if (!existing) {
      return sendError(res, 404, 'RESERVATION_NOT_FOUND', `Reservation ${req.params.reservationId} not found.`);
    }
    if (req.user.role === 'guest' && existing.userId !== req.user.id && existing.guestEmail !== req.user.email) {
      return sendError(res, 403, 'FORBIDDEN', 'You can only modify your own reservations.');
    }
    if (req.user.role === 'admin' && existing.userId !== req.user.id) {
      await assertHotelOwnership(store, req.user, existing.hotelId);
    }

    const [hotel, room, allRooms, existingReservations] = await Promise.all([
      store.getHotel(existing.hotelId),
      store.getRoom(existing.hotelId, existing.roomId),
      store.listRooms({ hotelId: existing.hotelId }),
      store.listReservations({ hotelId: existing.hotelId })
    ]);

    if (!hotel || !room) {
      return sendError(res, 404, 'NOT_FOUND', 'Property or room inventory record not found.');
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
        hotelCity: hotel.city,
        expressCheckIn: buildExpressCheckIn(updated, room)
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
      return sendError(res, 404, 'RESERVATION_NOT_FOUND', `Reservation ${req.params.reservationId} not found.`);
    }
    if (req.user.role === 'guest' && existing.userId !== req.user.id && existing.guestEmail !== req.user.email) {
      return sendError(res, 403, 'FORBIDDEN', 'You can only cancel your own reservations.');
    }
    if (req.user.role === 'admin' && existing.userId !== req.user.id) {
      await assertHotelOwnership(store, req.user, existing.hotelId);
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

    await store.recordActivityEvent?.({
      hotelId: existing.hotelId,
      roomId: existing.roomId,
      roomNumber: existing.roomId,
      guestId: existing.userId || req.user.id,
      guestName: existing.guestName,
      guestEmail: existing.guestEmail,
      eventType: 'BOOKING_CANCELLED',
      summary: `Cancelled booking ${existing.reservationId} (${existing.roomId})`,
      amount: existing.totalAmount
    }).catch(() => {});

    for (const promoted of result.notifiedWaitlist || []) {
      await store.recordActivityEvent?.({
        hotelId: promoted.hotelId,
        roomId: promoted.roomId || existing.roomId,
        roomNumber: promoted.roomId || existing.roomId,
        guestId: promoted.userId,
        guestName: promoted.guestName,
        guestEmail: promoted.guestEmail,
        eventType: 'WAITLIST_PROMOTED',
        summary: `Priority hold sent for ${promoted.roomId || existing.roomId} (${promoted.waitlistId})`
      }).catch(() => {});
    }

    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

reservationRouter.patch('/:reservationId/check-in', authenticate(), requireRole('staff', 'admin'), async (req, res, next) => {
  try {
    const store = getDataStore();
    const existing = await store.getReservation(req.params.reservationId);
    if (!existing) {
      return sendError(res, 404, 'RESERVATION_NOT_FOUND', `Reservation ${req.params.reservationId} not found.`);
    }
    await assertHotelOwnership(store, req.user, existing.hotelId);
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
    const existing = await store.getReservation(req.params.reservationId);
    if (!existing) {
      return sendError(res, 404, 'RESERVATION_NOT_FOUND', `Reservation ${req.params.reservationId} not found.`);
    }
    await assertHotelOwnership(store, req.user, existing.hotelId);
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
    for (const promoted of result.notifiedWaitlist || []) {
      await store.recordActivityEvent?.({
        hotelId: promoted.hotelId,
        roomId: promoted.roomId || result.reservation.roomId,
        roomNumber: promoted.roomId || result.reservation.roomId,
        guestId: promoted.userId,
        guestName: promoted.guestName,
        guestEmail: promoted.guestEmail,
        eventType: 'WAITLIST_PROMOTED',
        summary: `Priority hold sent for ${promoted.roomId || result.reservation.roomId} (${promoted.waitlistId})`
      }).catch(() => {});
    }
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

reservationRouter.patch('/:reservationId/express-checkin', authenticate(), async (req, res, next) => {
  try {
    const parsed = expressCheckInSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, 400, 'INVALID_EXPRESS_CHECKIN', 'Invalid Express Check-In payload.', parsed.error.flatten());
    }
    const store = getDataStore();
    const existing = await store.getReservation(req.params.reservationId);
    if (!existing) {
      return sendError(res, 404, 'RESERVATION_NOT_FOUND', `Reservation ${req.params.reservationId} not found.`);
    }
    if (req.user.role === 'guest' && existing.userId !== req.user.id && existing.guestEmail !== req.user.email) {
      return sendError(res, 403, 'FORBIDDEN', 'You can only update Express Check-In for your own reservations.');
    }
    if (req.user.role === 'admin' && existing.userId !== req.user.id) {
      await assertHotelOwnership(store, req.user, existing.hotelId);
    }

    const updated = await store.updateExpressCheckIn(req.params.reservationId, parsed.data);
    await store.appendAuditLog({
      actorId: req.user.id,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: 'EXPRESS_CHECKIN_UPDATED',
      entityType: 'reservation',
      entityId: updated.reservationId,
      hotelId: updated.hotelId,
      metadata: updated.expressCheckIn,
      ipAddress: req.ip
    });

    return res.json({ reservation: updated, expressCheckIn: updated.expressCheckIn });
  } catch (err) {
    return next(err);
  }
});

reservationRouter.patch('/:reservationId/verify-express-pass', authenticate(), requireRole('staff', 'admin'), async (req, res, next) => {
  try {
    const store = getDataStore();
    const existing = await store.getReservation(req.params.reservationId);
    if (!existing) {
      return sendError(res, 404, 'RESERVATION_NOT_FOUND', `Reservation ${req.params.reservationId} not found.`);
    }
    await assertHotelOwnership(store, req.user, existing.hotelId);

    if (req.body?.qrToken) {
      const check = verifyExpressPassToken(req.body.qrToken);
      if (!check.valid || check.payload.r !== existing.reservationId) {
        return sendError(
          res,
          400,
          check.reason || 'INVALID_EXPRESS_PASS_TOKEN',
          'Express Pass QR signature verification failed or mismatched reservation.'
        );
      }
    }

    if (existing.bookingStatus === 'Cancelled' || existing.bookingStatus === 'CheckedOut') {
      return sendError(
        res,
        409,
        'INVALID_PASS_STATE',
        `Cannot verify Express Pass when reservation status is ${existing.bookingStatus}.`
      );
    }

    if (existing.bookingStatus === 'CheckedIn' && existing.expressCheckIn?.passVerifiedAt) {
      return res.json({
        idempotent: true,
        message: `Express Pass ${existing.expressCheckIn?.code} was already verified.`,
        reservation: existing,
        expressCheckIn: existing.expressCheckIn,
        notifiedWaitlist: []
      });
    }

    let statusResult = { reservation: existing, notifiedWaitlist: [] };
    if (existing.bookingStatus === 'Confirmed') {
      statusResult = await store.updateReservationStatus(req.params.reservationId, 'CheckedIn');
    }

    const updated = await store.updateExpressCheckIn(req.params.reservationId, {
      idVerified: true,
      passVerifiedAt: new Date().toISOString(),
      passVerifiedBy: req.user.email
    });

    await store.appendAuditLog({
      actorId: req.user.id,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: 'EXPRESS_PASS_VERIFIED',
      entityType: 'reservation',
      entityId: updated.reservationId,
      hotelId: updated.hotelId,
      metadata: {
        passCode: updated.expressCheckIn?.code,
        roomId: updated.roomId,
        bookingStatus: updated.bookingStatus
      },
      ipAddress: req.ip
    });

    await store.recordActivityEvent?.({
      hotelId: updated.hotelId,
      roomId: updated.roomId,
      roomNumber: updated.roomId,
      guestId: updated.userId,
      guestName: updated.guestName,
      guestEmail: '',
      eventType: 'EXPRESS_CHECKIN_VERIFIED',
      summary: `Express Pass ${updated.expressCheckIn?.code || updated.reservationId} verified at desk`,
      amount: updated.totalAmount
    }).catch(() => {});

    return res.json({
      idempotent: false,
      message: `Express Pass ${updated.expressCheckIn?.code} verified.`,
      reservation: updated,
      expressCheckIn: updated.expressCheckIn,
      notifiedWaitlist: statusResult.notifiedWaitlist || []
    });
  } catch (err) {
    return next(err);
  }
});
