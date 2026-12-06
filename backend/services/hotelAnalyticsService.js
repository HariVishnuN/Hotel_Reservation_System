import { config } from '../config/env.js';
import { datesOverlap } from '../utils/dates.js';
import { roundCurrency } from '../utils/pricing.js';
import { getRateLimitStats } from '../middleware/rateLimiter.js';

export function calculateHotelOccupancy({ rooms, reservations, hotelId, checkIn, checkOut }) {
  const hotelRooms = rooms.filter((r) => r.hotelId === hotelId);
  const bookableRooms = hotelRooms.filter((r) => r.roomStatus !== 'Maintenance');
  const activeReservations = reservations.filter(
    (res) => res.hotelId === hotelId && (res.bookingStatus === 'Confirmed' || res.bookingStatus === 'CheckedIn')
  );

  let busyRoomIds;
  if (checkIn && checkOut) {
    busyRoomIds = new Set(
      activeReservations
        .filter((res) => datesOverlap(checkIn, checkOut, res.checkInDate, res.checkOutDate))
        .map((res) => res.roomId)
    );
    for (const room of bookableRooms) {
      if (room.roomStatus === 'Occupied' && !busyRoomIds.has(room.roomId)) {
        const hasBookingCoveringToday = activeReservations.some((r) => r.roomId === room.roomId);
        if (!hasBookingCoveringToday) {
          busyRoomIds.add(room.roomId);
        }
      }
    }
  } else {
    busyRoomIds = new Set(
      bookableRooms
        .filter((r) => r.roomStatus === 'Occupied' || r.roomStatus === 'Reserved')
        .map((r) => r.roomId)
    );
    for (const res of activeReservations) {
      busyRoomIds.add(res.roomId);
    }
  }

  const denominator = Math.max(1, bookableRooms.length);
  const occupiedCount = Math.min(bookableRooms.length, busyRoomIds.size);
  const occupancyRate = bookableRooms.length === 0 ? 0 : occupiedCount / denominator;

  return {
    totalRooms: hotelRooms.length,
    bookableRooms: bookableRooms.length,
    maintenanceRooms: hotelRooms.length - bookableRooms.length,
    occupiedOrReservedCount: occupiedCount,
    availableCount: Math.max(0, bookableRooms.length - occupiedCount),
    occupancyRate,
    occupancyPercent: Math.round(occupancyRate * 100)
  };
}

export async function buildAnalyticsReport({ store, hotelId = 'ALL', hotelIds = null }) {
  const [hotels, allRooms, allReservations, allWaitlist, telemetry] = await Promise.all([
    store.listHotels(),
    store.listRooms({}),
    store.listReservations({}),
    store.listWaitlist({}),
    store.listTelemetry(200)
  ]);

  const allowedSet = Array.isArray(hotelIds) ? new Set(hotelIds) : null;
  const targetHotels = hotelId && hotelId !== 'ALL'
    ? hotels.filter((h) => h.hotelId === hotelId && (!allowedSet || allowedSet.has(h.hotelId)))
    : allowedSet
      ? hotels.filter((h) => allowedSet.has(h.hotelId))
      : hotels;
  const targetHotelIdSet = new Set(targetHotels.map((h) => h.hotelId));
  const scopedRooms = allRooms.filter((r) => targetHotelIdSet.has(r.hotelId));
  const scopedReservations = allReservations.filter((r) => targetHotelIdSet.has(r.hotelId));
  const scopedWaitlist = allWaitlist.filter((w) => targetHotelIdSet.has(w.hotelId));

  const recognizedReservations = scopedReservations.filter((r) => r.bookingStatus !== 'Cancelled');
  const totalRevenue = roundCurrency(recognizedReservations.reduce((sum, r) => sum + Number(r.totalAmount || 0), 0));
  const totalRoomRevenue = roundCurrency(recognizedReservations.reduce((sum, r) => sum + Number(r.roomSubtotal || 0), 0));
  const totalNightsBooked = recognizedReservations.reduce((sum, r) => sum + Number(r.nights || 1), 0);
  const dynamicLiftRevenue = roundCurrency(
    recognizedReservations.reduce((sum, r) => {
      const base = Number(r.basePricePerNight || 0) * Number(r.nights || 1);
      return sum + (Number(r.roomSubtotal || 0) - base);
    }, 0)
  );

  const adr = totalNightsBooked > 0 ? roundCurrency(totalRoomRevenue / totalNightsBooked) : 0;
  const totalRoomsCount = scopedRooms.length;
  const maintenanceCount = scopedRooms.filter((r) => r.roomStatus === 'Maintenance').length;
  const occupiedCount = scopedRooms.filter((r) => r.roomStatus === 'Occupied').length;
  const reservedCount = scopedRooms.filter((r) => r.roomStatus === 'Reserved').length;
  const availableCount = scopedRooms.filter((r) => r.roomStatus === 'Available').length;
  const bookableCount = Math.max(1, totalRoomsCount - maintenanceCount);
  const activeBookedRooms = occupiedCount + reservedCount;
  const occupancyRate = totalRoomsCount > 0 ? roundCurrency((activeBookedRooms / bookableCount) * 100) : 0;
  const revpar = totalRoomsCount > 0 ? roundCurrency(totalRoomRevenue / totalRoomsCount) : 0;

  const byProperty = targetHotels.map((hotel) => {
    const hRooms = allRooms.filter((r) => r.hotelId === hotel.hotelId);
    const hRes = allReservations.filter((r) => r.hotelId === hotel.hotelId && r.bookingStatus !== 'Cancelled');
    const occ = calculateHotelOccupancy({ rooms: allRooms, reservations: allReservations, hotelId: hotel.hotelId });
    const hRevenue = roundCurrency(hRes.reduce((sum, r) => sum + Number(r.totalAmount || 0), 0));
    const hNights = hRes.reduce((sum, r) => sum + Number(r.nights || 1), 0);
    const hRoomSubtotal = hRes.reduce((sum, r) => sum + Number(r.roomSubtotal || 0), 0);
    return {
      hotelId: hotel.hotelId,
      name: hotel.name,
      stayCategory: hotel.stayCategory || 'Hotel',
      city: hotel.city,
      zone: hotel.zone || '',
      area: hotel.area || '',
      occupancyPricingEnabled: hotel.occupancyPricingEnabled,
      totalRooms: hRooms.length,
      availableRooms: occ.availableCount,
      occupiedOrReserved: occ.occupiedOrReservedCount,
      maintenanceRooms: occ.maintenanceRooms,
      occupancyPercent: occ.occupancyPercent,
      reservationsCount: hRes.length,
      revenue: hRevenue,
      adr: hNights > 0 ? roundCurrency(hRoomSubtotal / hNights) : 0,
      revpar: hRooms.length > 0 ? roundCurrency(hRoomSubtotal / hRooms.length) : 0
    };
  });

  const roomTypeMap = new Map();
  for (const room of scopedRooms) {
    const entry = roomTypeMap.get(room.roomType) || {
      roomType: room.roomType,
      inventoryCount: 0,
      bookingsCount: 0,
      revenue: 0,
      avgNightlyRate: 0,
      priceSum: 0
    };
    entry.inventoryCount += 1;
    entry.priceSum += Number(room.pricePerNight || 0);
    roomTypeMap.set(room.roomType, entry);
  }
  for (const res of recognizedReservations) {
    const entry = roomTypeMap.get(res.roomType) || {
      roomType: res.roomType,
      inventoryCount: 0,
      bookingsCount: 0,
      revenue: 0,
      avgNightlyRate: 0,
      priceSum: 0
    };
    entry.bookingsCount += 1;
    entry.revenue = roundCurrency(entry.revenue + Number(res.totalAmount || 0));
    roomTypeMap.set(res.roomType, entry);
  }
  const byRoomType = Array.from(roomTypeMap.values()).map((entry) => ({
    roomType: entry.roomType,
    inventoryCount: entry.inventoryCount,
    bookingsCount: entry.bookingsCount,
    revenue: entry.revenue,
    avgNightlyRate: entry.inventoryCount > 0 ? roundCurrency(entry.priceSum / entry.inventoryCount) : 0
  }));

  const bookingStatusCounts = {
    Confirmed: 0,
    CheckedIn: 0,
    CheckedOut: 0,
    Cancelled: 0
  };
  for (const res of scopedReservations) {
    if (bookingStatusCounts[res.bookingStatus] !== undefined) {
      bookingStatusCounts[res.bookingStatus] += 1;
    }
  }

  const latencies = telemetry.map((t) => Number(t.latencyMs || 0)).sort((a, b) => a - b);
  const avgLatencyMs = latencies.length > 0
    ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
    : 0;
  const p95LatencyMs = latencies.length > 0
    ? latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * 0.95))]
    : 0;

  const layerDistribution = { mongodb: 0, supabase: 0, hybrid: 0 };
  for (const item of telemetry) {
    if (layerDistribution[item.dataLayer] !== undefined) {
      layerDistribution[item.dataLayer] += 1;
    }
  }

  return {
    scope: hotelId || 'ALL',
    cloudMode: config.resolvedMode,
    summary: {
      totalRooms: totalRoomsCount,
      availableRooms: availableCount,
      reservedRooms: reservedCount,
      occupiedRooms: occupiedCount,
      maintenanceRooms: maintenanceCount,
      occupancyPercent: occupancyRate,
      totalReservations: scopedReservations.length,
      activeReservations: bookingStatusCounts.Confirmed + bookingStatusCounts.CheckedIn,
      totalRevenue,
      dynamicLiftRevenue,
      adr,
      revpar,
      waitlistWaiting: scopedWaitlist.filter((w) => w.status === 'Waiting').length,
      waitlistNotified: scopedWaitlist.filter((w) => w.status === 'Notified' || w.status === 'promoted').length
    },
    byProperty,
    byRoomType,
    bookingStatusCounts,
    telemetry: {
      sampleSize: telemetry.length,
      avgLatencyMs,
      p95LatencyMs,
      layerDistribution,
      recentEvents: telemetry.slice(0, 12),
      rateLimiter: getRateLimitStats()
    }
  };
}
