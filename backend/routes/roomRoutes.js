import { Router } from 'express';
import { getDataStore } from '../store/index.js';
import { config } from '../config/env.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import { calculateNights, datesOverlap } from '../utils/dates.js';
import { buildStayPriceBreakdown, computeDemandPulse, computeDynamicPricing } from '../utils/pricing.js';
import { calculateHotelOccupancy } from '../services/hotelAnalyticsService.js';
import { assertHotelOwnership, resolveAdminHotelScope } from '../utils/ownership.js';
import { AppError, sendError } from '../utils/errors.js';
import { createRoomSchema, roomSearchQuerySchema, updateRoomSchema } from '../validators/schemas.js';

export const roomRouter = Router();

roomRouter.get('/', authenticate({ optional: true }), async (req, res, next) => {
  try {
    const parsed = roomSearchQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return sendError(res, 400, 'INVALID_SEARCH_FILTERS', 'Invalid search filters.', parsed.error.flatten());
    }

    const q = parsed.data;
    if ((q.checkIn && !q.checkOut) || (!q.checkIn && q.checkOut)) {
      return sendError(res, 400, 'INVALID_DATE_RANGE', 'Provide both checkIn and checkOut dates together.');
    }

    let nights = 0;
    if (q.checkIn && q.checkOut) {
      nights = calculateNights(q.checkIn, q.checkOut);
      if (nights <= 0) {
        return sendError(res, 400, 'INVALID_DATE_RANGE', 'checkOut date must be after checkIn date.');
      }
      if (nights > 60) {
        return sendError(res, 400, 'MAX_NIGHTS_EXCEEDED', 'Maximum online booking window is 60 nights.');
      }
    }

    const facilityList = q.facilities
      ? q.facilities.split(',').map((item) => item.trim()).filter(Boolean)
      : [];

    const store = getDataStore();
    if (q.scope === 'mine' && !req.user) {
      return sendError(res, 401, 'UNAUTHORIZED', 'Authentication required for scoped room listing.');
    }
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

    const isOwnerView = q.scope === 'mine';
    enriched = enriched.filter((r) => {
      const parentHotel = hotelMap.get(r.hotelId);
      if (!isOwnerView) {
        if ((parentHotel?.publishedStatus || 'published') === 'draft') return false;
        if (r.roomStatus === 'Maintenance' && q.status !== 'Maintenance') return false;
      }
      return true;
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
      return sendError(res, 404, 'ROOM_NOT_FOUND', `Room ${roomId} not found at ${hotelId}.`);
    }
    const event = await store.recordActivityEvent({
      hotelId,
      ownerId: room.ownerId,
      roomId: room.roomId,
      roomNumber: room.roomId,
      guestId: req.user?.id || '',
      guestName: req.user?.fullName || 'Guest Browser',
      guestEmail: '',
      eventType: 'ROOM_VIEWED',
      summary: `Viewed ${room.roomType} ${room.roomId} (₹${room.pricePerNight}/nt)`,
      amount: room.pricePerNight
    });
    return res.status(201).json({ recorded: true, event });
  } catch (err) {
    return next(err);
  }
});

async function performRoomUpdate({ store, user, hotelId, roomId, data, ipAddress }) {
  await assertHotelOwnership(store, user, hotelId);
  const updated = await store.updateRoom(hotelId, roomId, data);
  await store.evaluateSavedStayAlerts?.(updated);
  await store.appendAuditLog({
    actorId: user.id,
    actorEmail: user.email,
    actorRole: user.role,
    action: 'ROOM_UPDATED',
    entityType: 'room',
    entityId: `${updated.hotelId}:${updated.roomId}`,
    hotelId: updated.hotelId,
    metadata: data,
    ipAddress
  });
  return updated;
}

async function performRoomDelete({ store, user, hotelId, roomId, ipAddress }) {
  await assertHotelOwnership(store, user, hotelId);
  const deleted = await store.deleteRoom(hotelId, roomId);
  await store.appendAuditLog({
    actorId: user.id,
    actorEmail: user.email,
    actorRole: user.role,
    action: 'ROOM_DELETED',
    entityType: 'room',
    entityId: `${deleted.hotelId}:${deleted.roomId}`,
    hotelId: deleted.hotelId,
    metadata: { roomType: deleted.roomType },
    ipAddress
  });
  return deleted;
}

async function resolveSingleOwnedRoomHotelId({ store, user, roomId, explicitHotelId }) {
  if (explicitHotelId) {
    return explicitHotelId;
  }
  const allMatches = await store.findRoomsByRoomId(roomId);
  if (allMatches.length === 0) {
    throw new AppError(404, `Room ${roomId} not found.`, 'ROOM_NOT_FOUND');
  }
  if (user.role === 'admin') {
    const ownedMatches = allMatches.filter((r) => r.ownerId === user.id);
    if (ownedMatches.length === 0) {
      throw new AppError(403, 'You can only view or manage properties that you own.', 'FORBIDDEN_PROPERTY_OWNER');
    }
    if (ownedMatches.length > 1) {
      throw new AppError(409, `Multiple owned hotels contain room ${roomId}; specify hotelId.`, 'AMBIGUOUS_ROOM_ID');
    }
    return ownedMatches[0].hotelId;
  }
  if (allMatches.length > 1) {
    throw new AppError(409, `Multiple hotels contain room ${roomId}; specify hotelId.`, 'AMBIGUOUS_ROOM_ID');
  }
  return allMatches[0].hotelId;
}

roomRouter.post('/', authenticate(), requireRole('staff', 'admin'), async (req, res, next) => {
  try {
    const parsed = createRoomSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, 400, 'INVALID_ROOM_DATA', 'Invalid room inventory data.', parsed.error.flatten());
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

roomRouter.patch('/:roomId', authenticate(), requireRole('staff', 'admin'), async (req, res, next) => {
  try {
    const parsed = updateRoomSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, 400, 'INVALID_ROOM_UPDATE', 'Invalid room update payload.', parsed.error.flatten());
    }
    const store = getDataStore();
    const explicitHotelId = typeof req.query.hotelId === 'string'
      ? req.query.hotelId
      : typeof req.body?.hotelId === 'string'
        ? req.body.hotelId
        : null;
    const hotelId = await resolveSingleOwnedRoomHotelId({
      store,
      user: req.user,
      roomId: req.params.roomId,
      explicitHotelId
    });
    const updated = await performRoomUpdate({
      store,
      user: req.user,
      hotelId,
      roomId: req.params.roomId.toUpperCase(),
      data: parsed.data,
      ipAddress: req.ip
    });
    return res.json({ room: updated });
  } catch (err) {
    return next(err);
  }
});

roomRouter.patch('/:hotelId/:roomId', authenticate(), requireRole('staff', 'admin'), async (req, res, next) => {
  try {
    const parsed = updateRoomSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, 400, 'INVALID_ROOM_UPDATE', 'Invalid room update payload.', parsed.error.flatten());
    }
    const store = getDataStore();
    const updated = await performRoomUpdate({
      store,
      user: req.user,
      hotelId: req.params.hotelId,
      roomId: req.params.roomId,
      data: parsed.data,
      ipAddress: req.ip
    });
    return res.json({ room: updated });
  } catch (err) {
    return next(err);
  }
});

roomRouter.delete('/:roomId', authenticate(), requireRole('admin'), async (req, res, next) => {
  try {
    const store = getDataStore();
    const explicitHotelId = typeof req.query.hotelId === 'string' ? req.query.hotelId : null;
    const hotelId = await resolveSingleOwnedRoomHotelId({
      store,
      user: req.user,
      roomId: req.params.roomId,
      explicitHotelId
    });
    const deleted = await performRoomDelete({
      store,
      user: req.user,
      hotelId,
      roomId: req.params.roomId.toUpperCase(),
      ipAddress: req.ip
    });
    return res.json({ deleted });
  } catch (err) {
    return next(err);
  }
});

roomRouter.delete('/:hotelId/:roomId', authenticate(), requireRole('admin'), async (req, res, next) => {
  try {
    const store = getDataStore();
    const deleted = await performRoomDelete({
      store,
      user: req.user,
      hotelId: req.params.hotelId,
      roomId: req.params.roomId,
      ipAddress: req.ip
    });
    return res.json({ deleted });
  } catch (err) {
    return next(err);
  }
});
