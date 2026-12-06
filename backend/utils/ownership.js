import { AppError } from './errors.js';

export async function assertHotelOwnership(store, user, hotelId) {
  const hotel = await store.getHotel(hotelId);
  if (!hotel) {
    throw new AppError(404, `Hotel ${hotelId} not found`, 'HOTEL_NOT_FOUND');
  }
  if (user?.role === 'admin' && hotel.ownerId !== user.id) {
    throw new AppError(403, 'You can only view or manage properties that you own.', 'FORBIDDEN_PROPERTY_OWNER');
  }
  return hotel;
}

export async function resolveAdminHotelScope(store, user, requestedHotelId) {
  if (!user || user.role !== 'admin') {
    return { isAdminScoped: false, hotelIds: null, ownedHotels: null };
  }
  const ownedHotels = await store.listHotels({ ownerId: user.id });
  const ownedIds = ownedHotels.map((h) => h.hotelId);
  if (requestedHotelId && requestedHotelId !== 'ALL') {
    if (!ownedIds.includes(requestedHotelId)) {
      throw new AppError(403, 'You can only view or manage properties that you own.', 'FORBIDDEN_PROPERTY_OWNER');
    }
    return { isAdminScoped: true, hotelIds: [requestedHotelId], ownedHotels };
  }
  return { isAdminScoped: true, hotelIds: ownedIds, ownedHotels };
}
