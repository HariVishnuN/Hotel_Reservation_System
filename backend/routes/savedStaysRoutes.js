import { Router } from 'express';
import { getDataStore } from '../store/index.js';
import { authenticate } from '../middleware/auth.js';
import { sendError } from '../utils/errors.js';
import { savedStaySchema } from '../validators/schemas.js';

export const savedStaysRouter = Router();

savedStaysRouter.get('/', authenticate(), async (req, res, next) => {
  try {
    const store = getDataStore();
    const [saved, rooms, hotels] = await Promise.all([
      store.listSavedStays(req.user.id),
      store.listRooms({}),
      store.listHotels()
    ]);

    const roomMap = new Map(rooms.map((r) => [`${r.hotelId}:${r.roomId}`, r]));
    const hotelMap = new Map(hotels.map((h) => [h.hotelId, h]));

    const enriched = saved
      .map((entry) => {
        const room = roomMap.get(`${entry.hotelId}:${entry.roomId}`);
        const hotel = hotelMap.get(entry.hotelId);
        if (!room || !hotel) return null;
        return {
          ...entry,
          roomTitle: room.title,
          roomType: room.roomType,
          roomCapacity: room.roomCapacity,
          currentPricePerNight: room.pricePerNight,
          roomStatus: room.roomStatus,
          facilities: room.facilities,
          hotelName: hotel.name,
          hotelCity: hotel.city,
          hotelZone: hotel.zone
        };
      })
      .filter(Boolean);

    return res.json({ savedStays: enriched });
  } catch (err) {
    return next(err);
  }
});

savedStaysRouter.post('/', authenticate(), async (req, res, next) => {
  try {
    const parsed = savedStaySchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, 400, 'INVALID_SAVED_STAY', 'Invalid saved stay payload.', parsed.error.flatten());
    }
    const store = getDataStore();
    const room = await store.getRoom(parsed.data.hotelId, parsed.data.roomId);
    if (!room) {
      return sendError(res, 404, 'ROOM_NOT_FOUND', `Room ${parsed.data.roomId} not found at ${parsed.data.hotelId}.`);
    }
    const saved = await store.upsertSavedStay(req.user.id, {
      ...parsed.data,
      savedPricePerNight: room.pricePerNight
    });
    return res.status(201).json({ savedStay: saved });
  } catch (err) {
    return next(err);
  }
});

savedStaysRouter.delete('/:hotelId/:roomId', authenticate(), async (req, res, next) => {
  try {
    const store = getDataStore();
    await store.removeSavedStay(req.user.id, req.params.hotelId, req.params.roomId);
    return res.json({ removed: true });
  } catch (err) {
    return next(err);
  }
});
