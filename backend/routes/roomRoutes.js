import { Router } from 'express';
import { getDataStore } from '../store/index.js';
import { config } from '../config/env.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import { calculateNights, datesOverlap } from '../utils/dates.js';
import { buildStayPriceBreakdown, computeDemandPulse, computeDynamicPricing } from '../utils/pricing.js';
import { calculateHotelOccupancy } from '../services/hotelAnalyticsService.js';
import { assertHotelOwnership, resolveAdminHotelScope } from '../utils/ownership.js';
import { createRoomSchema, roomSearchQuerySchema, updateRoomSchema } from '../validators/schemas.js';

export const roomRouter = Router();

roomRouter.get('/', authenticate({ optional: true }), async (req, res, next) => {
  try {
    const parsed = roomSearchQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid search filters.', details: parsed.error.flatten() });
    }

    const q = parsed.data;
    if ((q.checkIn && !q.checkOut) || (!q.checkIn && q.checkOut)) {
      return res.status(400).json({ error: 'Provide both checkIn and checkOut dates together.' });
    }

    let nights = 0;
    if (q.checkIn && q.checkOut) {
      nights = calculateNights(q.checkIn, q.checkOut);
      if (nights <= 0) {
        return res.status(400).json({ error: 'checkOut date must be after checkIn date.' });
      }
      if (nights > 60) {
        return res.status(400).json({ error: 'Maximum online booking window is 60 nights.' });
      }
    }

    const facilityList = q.facilities
      ? q.facilities.split(',').map((item) => item.trim()).filter(Boolean)
      : [];

    const store = getDataStore();
    const scopeInfo = q.scope === 'mine' && req.user?.role === 'admin'
      ? await resolveAdminHotelScope(store, req.user, q.hotelId)
      : { isAdminScoped: false, hotelIds: null };

    const [hotels, allRooms, filteredRooms, activeReservations] = await Promise.all([
      store.listHotels(),
      store.listRooms({}),
      store.listRooms({
        hotelId: q.hotelId,
        hotelIds: scopeInfo.isAdminScoped ? scopeInfo.hotelIds : undefined,
        roomType: q.roomType,
        minCapacity: q.minCapacity,
        facilities: facilityList,
        status: q.status
      }),
      store.listReservations({})
    ]);

    const hotelMap = new Map(hotels.map((h) => [h.hotelId, h]));
    const occupancyCache = new Map();

    let enriched = filteredRooms.map((room) => {
      const hotel = hotelMap.get(room.hotelId) || {
        hotelId: room.hotelId,
        name: room.hotelName || room.hotelId,
        stayCategory: room.stayCategory || 'Hotel',
        city: room.city || '',
        zone: room.zone || '',
        area: room.area || '',
        landmark: room.landmark || '',
        taxRate: 0.12,
        occupancyPricingEnabled: true
      };

      const baseRate = room.pricesPerNight ?? room.pricePerNight;

      if (!occupancyCache.has(room.hotelId)) {
        occupancyCache.set(
          room.hotelId,
          calculateHotelOccupancy({
            rooms: allRooms,
            reservations: activeReservations,
            hotelId: room.hotelId,
            checkIn: q.checkIn,
            checkOut: q.checkOut
          })
        );
      }

      const hotelOcc = occupancyCache.get(room.hotelId);
      const pricing = computeDynamicPricing({
        basePricePerNight: baseRate,
        occupancyRate: hotelOcc.occupancyRate,
        enabled: config.enableDynamicPricing && hotel.occupancyPricingEnabled,
        yieldAutopilot: hotel.yieldAutopilot
      });
      const demandPulse = computeDemandPulse({
        occupancyRate: hotelOcc.occupancyRate,
        pricingTier: pricing.tier
      });

      const bookedRanges = room.bookedRanges || [];
      const overlappingReservation = q.checkIn && q.checkOut
        ? activeReservations.find(
            (res) =>
              res.hotelId === room.hotelId &&
              res.roomId === room.roomId &&
              (res.bookingStatus === 'Confirmed' || res.bookingStatus === 'CheckedIn') &&
              datesOverlap(q.checkIn, q.checkOut, res.checkInDate, res.checkOutDate)
          ) || bookedRanges.find(
            (range) =>
              (range.bookingStatus === 'Confirmed' || range.bookingStatus === 'CheckedIn') &&
              datesOverlap(q.checkIn, q.checkOut, range.checkInDate, range.checkOutDate)
          )
        : null;

      let isAvailableForDates = room.roomStatus !== 'Maintenance';
      let availabilityReason = 'Ready for instant booking';

      if (room.roomStatus === 'Maintenance') {
        isAvailableForDates = false;
        availabilityReason = 'Temporarily under scheduled maintenance';
      } else if (overlappingReservation) {
        isAvailableForDates = false;
        availabilityReason = `Booked ${overlappingReservation.checkInDate} to ${overlappingReservation.checkOutDate}`;
      } else if (!q.checkIn && (room.roomStatus === 'Occupied' || room.roomStatus === 'Reserved')) {
        availabilityReason = `Currently ${room.roomStatus} (select future dates to verify window)`;
      }

      const stayBreakdown = nights > 0
        ? buildStayPriceBreakdown({
            basePricePerNight: baseRate,
            effectivePricePerNight: pricing.effectivePricePerNight,
            dynamicPricingFactor: pricing.factor,
            dynamicPricingLabel: pricing.label,
            nights,
            taxRate: hotel.taxRate
          })
        : null;

      return {
        ...room,
        ownerId: hotel.ownerId || room.ownerId,
        hotelName: hotel.name,
        stayCategory: hotel.stayCategory || room.stayCategory || 'Hotel',
        zone: hotel.zone || room.zone || '',
        city: hotel.city || room.city || '',
        area: hotel.area || room.area || '',
        landmark: hotel.landmark || hotel.nearbyLandmarks || room.landmark || '',
        hotelCity: hotel.city || room.city || '',
        hotelZone: hotel.zone || room.zone || '',
        nearbyLandmarks: hotel.landmark || hotel.nearbyLandmarks || room.landmark || '',
        pricesPerNight: baseRate,
        pricePerNight: baseRate,
        bookedRanges,
        hotelOccupancyPercent: hotelOcc.occupancyPercent,
        effectivePricePerNight: pricing.effectivePricePerNight,
        dynamicPricingFactor: pricing.factor,
        dynamicPricingLabel: pricing.label,
        dynamicPricingTier: pricing.tier,
        demandPulse,
        isAvailableForDates,
        availabilityReason,
        stayBreakdown
      };
    });

    if (q.zone && q.zone !== 'ALL') {
      const targetZone = q.zone.toLowerCase();
      enriched = enriched.filter((r) => (r.zone || r.hotelZone || '').toLowerCase() === targetZone);
    }
    if (q.stayCategory && q.stayCategory !== 'ALL') {
      const targetCat = q.stayCategory.toLowerCase();
      enriched = enriched.filter((r) => (r.stayCategory || '').toLowerCase() === targetCat);
    }
    if (q.cityArea && q.cityArea !== 'ALL') {
      const needleArea = q.cityArea.toLowerCase();
      enriched = enriched.filter((r) =>
        `${r.city} ${r.area} ${r.zone}`.toLowerCase().includes(needleArea)
      );
    }
    if (q.search) {
      const needle = q.search.toLowerCase();
      enriched = enriched.filter((r) => {
        const haystack = [
          r.hotelId,
          r.hotelName,
          r.stayCategory,
          r.city,
          r.area,
          r.zone,
          r.landmark,
          r.roomId,
          r.roomType,
          r.title,
          r.description,
          ...(r.facilities || [])
        ]
          .join(' ')
          .toLowerCase();
        return haystack.includes(needle);
      });
    }
    if (q.minPrice !== undefined) {
      enriched = enriched.filter((r) => r.effectivePricePerNight >= q.minPrice);
    }
    if (q.maxPrice !== undefined) {
      enriched = enriched.filter((r) => r.effectivePricePerNight <= q.maxPrice);
    }
    if (q.includeUnavailable === 'false') {
      enriched = enriched.filter((r) => r.isAvailableForDates);
    }

    const sortBy = q.sortBy || 'price_asc';
    enriched.sort((a, b) => {
      if (sortBy === 'price_desc') return b.effectivePricePerNight - a.effectivePricePerNight;
      if (sortBy === 'capacity_desc') return b.roomCapacity - a.roomCapacity;
      if (sortBy === 'room_id') return `${a.hotelId}:${a.roomId}`.localeCompare(`${b.hotelId}:${b.roomId}`);
      return a.effectivePricePerNight - b.effectivePricePerNight;
    });

    return res.json({
      count: enriched.length,
      filters: { ...q, facilities: facilityList, nights },
      rooms: enriched
    });
  } catch (err) {
    return next(err);
  }
});

roomRouter.post('/:hotelId/:roomId/view', authenticate({ optional: true }), async (req, res, next) => {
  try {
    const store = getDataStore();
    const { hotelId, roomId } = req.params;
    const room = await store.getRoom(hotelId, roomId);
    if (!room) {
      return res.status(404).json({ error: `Room ${roomId} not found at ${hotelId}.` });
    }
    const event = await store.recordActivityEvent({
      hotelId,
      ownerId: room.ownerId,
      roomId: room.roomId,
      roomNumber: room.roomId,
      guestId: req.user?.id || '',
      guestName: req.user?.fullName || 'Guest Browser',
      guestEmail: req.user?.email || '',
      eventType: 'ROOM_VIEWED',
      summary: `Viewed ${room.roomType} ${room.roomId} (₹${room.pricePerNight}/nt)`,
      amount: room.pricePerNight
    });
    return res.status(201).json({ recorded: true, event });
  } catch (err) {
    return next(err);
  }
});

roomRouter.post('/', authenticate(), requireRole('staff', 'admin'), async (req, res, next) => {
  try {
    const parsed = createRoomSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid room inventory data.', details: parsed.error.flatten() });
    }
    const store = getDataStore();
    await assertHotelOwnership(store, req.user, parsed.data.hotelId);
    const created = await store.createRoom(parsed.data);
    await store.appendAuditLog({
      actorId: req.user.id,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: 'ROOM_CREATED',
      entityType: 'room',
      entityId: `${created.hotelId}:${created.roomId}`,
      hotelId: created.hotelId,
      metadata: {
        roomType: created.roomType,
        pricePerNight: created.pricePerNight,
        roomCapacity: created.roomCapacity
      },
      ipAddress: req.ip
    });
    return res.status(201).json({ room: created });
  } catch (err) {
    return next(err);
  }
});

roomRouter.patch('/:hotelId/:roomId', authenticate(), requireRole('staff', 'admin'), async (req, res, next) => {
  try {
    const parsed = updateRoomSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid room update payload.', details: parsed.error.flatten() });
    }
    const store = getDataStore();
    await assertHotelOwnership(store, req.user, req.params.hotelId);
    const updated = await store.updateRoom(req.params.hotelId, req.params.roomId, parsed.data);
    await store.evaluateSavedStayAlerts?.(updated);
    await store.appendAuditLog({
      actorId: req.user.id,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: 'ROOM_UPDATED',
      entityType: 'room',
      entityId: `${updated.hotelId}:${updated.roomId}`,
      hotelId: updated.hotelId,
      metadata: parsed.data,
      ipAddress: req.ip
    });
    return res.json({ room: updated });
  } catch (err) {
    return next(err);
  }
});

roomRouter.delete('/:hotelId/:roomId', authenticate(), requireRole('admin'), async (req, res, next) => {
  try {
    const store = getDataStore();
    await assertHotelOwnership(store, req.user, req.params.hotelId);
    const deleted = await store.deleteRoom(req.params.hotelId, req.params.roomId);
    await store.appendAuditLog({
      actorId: req.user.id,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: 'ROOM_DELETED',
      entityType: 'room',
      entityId: `${deleted.hotelId}:${deleted.roomId}`,
      hotelId: deleted.hotelId,
      metadata: { roomType: deleted.roomType },
      ipAddress: req.ip
    });
    return res.json({ deleted });
  } catch (err) {
    return next(err);
  }
});
