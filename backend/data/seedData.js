import fs from 'node:fs';
import path from 'node:path';
import { addDaysIso, todayIsoUtc } from '../utils/dates.js';
import { DEFAULT_YIELD_AUTOPILOT } from '../utils/pricing.js';
import { normalizeHousekeepingStatus } from '../validators/schemas.js';

const DATASET_PATH = path.resolve(process.cwd(), 'mongodb', 'dataset.json');
const rawDataset = JSON.parse(fs.readFileSync(DATASET_PATH, 'utf8'));
const today = todayIsoUtc();

export const DEFAULT_DEMO_OWNER_ID = 'usr-seed-admin';
export const DEFAULT_DEMO_OWNER_EMAIL = 'admin@aetherstay.cloud';

export const DATASET_VERSION = rawDataset.datasetVersion;
export const SEED_HOTELS = rawDataset.hotels.map((hotel) => ({
  ...hotel,
  heroImageUrl: hotel.heroImageUrl || '',
  checkInTime: hotel.checkInTime || '14:00',
  checkOutTime: hotel.checkOutTime || '11:00',
  publishedStatus: hotel.publishedStatus || 'published',
  ownerId: hotel.ownerId || DEFAULT_DEMO_OWNER_ID,
  ownerEmail: hotel.ownerEmail || DEFAULT_DEMO_OWNER_EMAIL,
  yieldAutopilot: hotel.yieldAutopilot || { ...DEFAULT_YIELD_AUTOPILOT }
}));

const hotelOwnerLookup = new Map(SEED_HOTELS.map((hotel) => [hotel.hotelId, hotel.ownerId]));

export const SEED_ROOMS = rawDataset.rooms.map((room) => {
  const bookedRanges = (room.bookedRanges || []).map((range) => ({
    reservationId: range.reservationId,
    checkInDate: range.checkInDate || addDaysIso(today, range.offsetStartDays ?? 0),
    checkOutDate: range.checkOutDate || addDaysIso(today, range.offsetEndDays ?? 2),
    bookingStatus: range.bookingStatus || 'Confirmed'
  }));

  return {
    ...room,
    ownerId: room.ownerId || hotelOwnerLookup.get(room.hotelId) || DEFAULT_DEMO_OWNER_ID,
    housekeepingStatus: normalizeHousekeepingStatus(room.housekeepingStatus || 'Clean'),
    maintenanceNote: room.maintenanceNote || '',
    pricePerNight: room.pricesPerNight,
    pricesPerNight: room.pricesPerNight,
    effectivePricePerNight: room.pricesPerNight,
    bookedRanges,
    version: 1
  };
});

export const SEED_RESERVATIONS = [
  {
    reservationId: 'RES-202611-1001',
    hotelId: 'INN-BLR-02',
    roomId: 'RM-201',
    roomType: 'Deluxe',
    userId: 'usr-seed-ananya',
    guestName: 'Ananya Rao',
    guestEmail: 'ananya.rao@example.com',
    guestsCount: 2,
    checkInDate: addDaysIso(today, -1),
    checkOutDate: addDaysIso(today, 2),
    nights: 3,
    basePricePerNight: 135,
    effectivePricePerNight: 135,
    dynamicPricingFactor: 1.0,
    dynamicPricingLabel: 'Standard Demand',
    roomSubtotal: 405,
    taxesAndFees: 48.6,
    totalAmount: 453.6,
    bookingStatus: 'CheckedIn',
    specialRequests: 'Early Whitefield ITPL shuttle and late workspace checkout.',
    createdAt: new Date(Date.now() - 86400000 * 2).toISOString(),
    updatedAt: new Date(Date.now() - 86400000).toISOString()
  },
  {
    reservationId: 'RES-202611-1002',
    hotelId: 'INN-CHN-02',
    roomId: 'RM-202',
    roomType: 'Deluxe',
    userId: 'usr-seed-rohan',
    guestName: 'Rohan Kulkarni',
    guestEmail: 'rohan.k@example.com',
    guestsCount: 2,
    checkInDate: addDaysIso(today, 2),
    checkOutDate: addDaysIso(today, 5),
    nights: 3,
    basePricePerNight: 115,
    effectivePricePerNight: 115,
    dynamicPricingFactor: 1.0,
    dynamicPricingLabel: 'Standard Demand',
    roomSubtotal: 345,
    taxesAndFees: 41.4,
    totalAmount: 386.4,
    bookingStatus: 'Confirmed',
    specialRequests: 'Quiet room facing OMR courtyard.',
    createdAt: new Date(Date.now() - 86400000 * 3).toISOString(),
    updatedAt: new Date(Date.now() - 86400000 * 3).toISOString()
  },
  {
    reservationId: 'RES-202611-1003',
    hotelId: 'HTL-MUM-03',
    roomId: 'RM-305',
    roomType: 'Executive Suite',
    userId: 'usr-seed-ananya',
    guestName: 'Ananya Rao',
    guestEmail: 'ananya.rao@example.com',
    guestsCount: 2,
    checkInDate: addDaysIso(today, 0),
    checkOutDate: addDaysIso(today, 3),
    nights: 3,
    basePricePerNight: 270,
    effectivePricePerNight: 270,
    dynamicPricingFactor: 1.0,
    dynamicPricingLabel: 'Standard Demand',
    roomSubtotal: 810,
    taxesAndFees: 97.2,
    totalAmount: 907.2,
    bookingStatus: 'CheckedIn',
    specialRequests: 'Airport pickup confirmed.',
    createdAt: new Date(Date.now() - 86400000 * 4).toISOString(),
    updatedAt: new Date(Date.now() - 3600000 * 5).toISOString()
  },
  {
    reservationId: 'RES-202611-1004',
    hotelId: 'HTL-GOA-02',
    roomId: 'RM-205',
    roomType: 'Deluxe',
    userId: 'usr-seed-meera',
    guestName: 'Meera Nair',
    guestEmail: 'meera.nair@example.com',
    guestsCount: 2,
    checkInDate: addDaysIso(today, -6),
    checkOutDate: addDaysIso(today, -3),
    nights: 3,
    basePricePerNight: 185,
    effectivePricePerNight: 203.5,
    dynamicPricingFactor: 1.1,
    dynamicPricingLabel: 'High Demand (+10%)',
    roomSubtotal: 610.5,
    taxesAndFees: 73.26,
    totalAmount: 683.76,
    bookingStatus: 'CheckedOut',
    specialRequests: 'Sunset ocean balcony.',
    createdAt: new Date(Date.now() - 86400000 * 10).toISOString(),
    updatedAt: new Date(Date.now() - 86400000 * 3).toISOString()
  }
];

export const SEED_WAITLIST = [
  {
    waitlistId: 'WL-202611-901',
    hotelId: 'INN-BLR-02',
    roomId: 'RM-201',
    roomType: 'Deluxe',
    userId: 'usr-seed-meera',
    guestName: 'Meera Nair',
    guestEmail: 'meera.nair@example.com',
    checkInDate: addDaysIso(today, 2),
    checkOutDate: addDaysIso(today, 4),
    status: 'Waiting',
    notificationPayload: null,
    notifiedAt: null,
    createdAt: new Date(Date.now() - 3600000 * 8).toISOString()
  }
];

export const SEED_AUDIT_LOGS = [
  {
    id: 'aud-seed-1',
    actorId: 'usr-seed-admin',
    actorEmail: 'operations@aetherstay.cloud',
    actorRole: 'admin',
    action: 'ROOM_STATUS_UPDATED',
    entityType: 'room',
    entityId: 'HTL-GOA-02:RM-208',
    hotelId: 'HTL-GOA-02',
    metadata: { roomStatus: 'Maintenance', housekeepingStatus: 'In Progress' },
    ipAddress: '127.0.0.1',
    createdAt: new Date(Date.now() - 86400000).toISOString()
  },
  {
    id: 'aud-seed-2',
    actorId: 'usr-seed-staff',
    actorEmail: 'frontdesk@aetherstay.cloud',
    actorRole: 'staff',
    action: 'RESERVATION_CHECKED_IN',
    entityType: 'reservation',
    entityId: 'RES-202611-1001',
    hotelId: 'INN-BLR-02',
    metadata: { roomId: 'RM-201', guestEmail: 'ananya.rao@example.com' },
    ipAddress: '127.0.0.1',
    createdAt: new Date(Date.now() - 3600000 * 12).toISOString()
  }
];
