import { z } from 'zod';
import { isValidIsoDate } from '../utils/dates.js';

export const ROOM_TYPES = ['Standard', 'Deluxe', 'Executive Suite', 'Family Villa', 'Presidential Suite'];
export const STAY_CATEGORIES = ['Hotel', 'Inn', 'Heritage Hotel'];
export const ROOM_STATUSES = ['Available', 'Reserved', 'Occupied', 'Maintenance'];
export const HOUSEKEEPING_STATUSES = ['Clean', 'Needs Cleaning', 'Dirty', 'In Progress', 'Inspected'];
export const PUBLISHED_STATUSES = ['published', 'draft'];
export const BOOKING_STATUSES = ['Confirmed', 'CheckedIn', 'CheckedOut', 'Cancelled'];
export const USER_ROLES = ['guest', 'staff', 'admin'];

export function normalizeHousekeepingStatus(status) {
  if (status === 'Dirty' || status === 'In Progress') return 'Needs Cleaning';
  if (status === 'Clean' || status === 'Needs Cleaning' || status === 'Inspected') return status;
  return 'Clean';
}

const isoDateString = z.string().refine(isValidIsoDate, {
  message: 'Expected YYYY-MM-DD valid calendar date'
});

const optionalNumericQuery = (schema) =>
  z.preprocess((val) => (val === '' || val === null || val === undefined ? undefined : val), schema.optional());

export const roomSearchQuerySchema = z.object({
  hotelId: z.string().trim().optional(),
  zone: z.string().trim().optional(),
  stayCategory: z.string().trim().optional(),
  cityArea: z.string().trim().max(100).optional(),
  search: z.string().trim().max(100).optional(),
  checkIn: isoDateString.optional(),
  checkOut: isoDateString.optional(),
  roomType: z.string().trim().optional(),
  minCapacity: optionalNumericQuery(z.coerce.number().int().min(1).max(12)),
  minPrice: optionalNumericQuery(z.coerce.number().min(0)),
  maxPrice: optionalNumericQuery(z.coerce.number().min(0)),
  facilities: z.string().optional(),
  status: z.string().trim().optional(),
  includeUnavailable: z.enum(['true', 'false']).optional(),
  scope: z.enum(['all', 'mine']).optional(),
  sortBy: z.enum(['price_asc', 'price_desc', 'capacity_desc', 'room_id', 'recommended']).optional()
});

export const savedStaySchema = z.object({
  hotelId: z.string().trim().min(3).max(40),
  roomId: z.string().trim().min(2).max(30),
  targetMaxPrice: z.coerce.number().positive().max(500000).optional().nullable(),
  alertOnPriceDrop: z.boolean().default(true),
  alertOnAvailable: z.boolean().default(true)
});

export const createRoomSchema = z.object({
  hotelId: z.string().trim().min(3).max(40),
  roomId: z.string().trim().min(2).max(30),
  roomType: z.enum(ROOM_TYPES),
  roomCapacity: z.coerce.number().int().min(1).max(12),
  pricePerNight: z.coerce.number().positive().max(500000),
  roomStatus: z.enum(ROOM_STATUSES).default('Available'),
  housekeepingStatus: z.enum(HOUSEKEEPING_STATUSES).default('Clean'),
  maintenanceNote: z.string().trim().max(300).optional().default(''),
  facilities: z.array(z.string().trim().min(1).max(50)).min(1).max(20),
  floor: z.coerce.number().int().min(1).max(100).default(1),
  title: z.string().trim().min(3).max(100),
  description: z.string().trim().min(5).max(500)
});

export const updateRoomSchema = z.object({
  roomType: z.enum(ROOM_TYPES).optional(),
  roomCapacity: z.coerce.number().int().min(1).max(12).optional(),
  pricePerNight: z.coerce.number().positive().max(500000).optional(),
  roomStatus: z.enum(ROOM_STATUSES).optional(),
  housekeepingStatus: z.enum(HOUSEKEEPING_STATUSES).optional(),
  maintenanceNote: z.string().trim().max(300).optional(),
  facilities: z.array(z.string().trim().min(1).max(50)).min(1).max(20).optional(),
  floor: z.coerce.number().int().min(1).max(100).optional(),
  title: z.string().trim().min(3).max(100).optional(),
  description: z.string().trim().min(5).max(500).optional()
}).refine((payload) => Object.keys(payload).length > 0, {
  message: 'At least one field is required for update'
});

export const createReservationSchema = z.object({
  hotelId: z.string().trim().min(3).max(40),
  roomId: z.string().trim().min(2).max(30),
  checkInDate: isoDateString,
  checkOutDate: isoDateString,
  guestsCount: z.coerce.number().int().min(1).max(12),
  guestName: z.string().trim().min(2).max(100).optional(),
  specialRequests: z.string().trim().max(500).optional(),
  idempotencyKey: z.string().trim().min(4).max(120).optional()
});

export const waitlistCreateSchema = z.object({
  hotelId: z.string().trim().min(3).max(40),
  roomId: z.string().trim().min(2).max(30).optional().nullable(),
  roomType: z.enum(ROOM_TYPES).optional().nullable(),
  checkInDate: isoDateString,
  checkOutDate: isoDateString
});

export const authSignupSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(6).max(128),
  fullName: z.string().trim().min(2).max(100),
  role: z.enum(USER_ROLES).default('guest'),
  accessCode: z.string().trim().max(80).optional()
});

export const verifyOtpSchema = z.object({
  email: z.string().trim().email(),
  token: z.string().trim().regex(/^\d{6}$/, { message: 'Enter the 6-digit OTP verification code.' }),
  purpose: z.enum(['signup', 'login']).default('signup')
});

export const resendOtpSchema = z.object({
  email: z.string().trim().email(),
  purpose: z.enum(['signup', 'login']).default('signup')
});

export const authLoginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(6).max(128)
});

export const updateReservationDatesSchema = z.object({
  checkInDate: isoDateString,
  checkOutDate: isoDateString,
  guestsCount: z.coerce.number().int().min(1).max(12).optional()
});

export const updateHotelPricingSchema = z.object({
  occupancyPricingEnabled: z.boolean()
});

export const conciergeRecommendSchema = z.object({
  query: z.string().trim().min(2).max(300),
  checkIn: isoDateString.optional(),
  checkOut: isoDateString.optional(),
  guests: optionalNumericQuery(z.coerce.number().int().min(1).max(12))
});

export const stressTestReservationSchema = z.object({
  hotelId: z.string().trim().min(3).max(40).optional(),
  roomId: z.string().trim().min(2).max(30),
  checkIn: isoDateString.optional(),
  checkOut: isoDateString.optional(),
  checkInDate: isoDateString.optional(),
  checkOutDate: isoDateString.optional(),
  concurrency: z.coerce.number().int().min(2).max(15).default(10)
});

export const ARRIVAL_WINDOWS = ['12:00 - 14:00', '14:00 - 16:00', '16:00 - 18:00', '18:00 - 21:00', '21:00+'];

export const expressCheckInSchema = z.object({
  arrivalWindow: z.enum(ARRIVAL_WINDOWS).optional(),
  idVerified: z.boolean().optional()
});

export const createHotelSchema = z.object({
  name: z.string().trim().min(3).max(100),
  code: z.string().trim().min(2).max(24).optional(),
  city: z.string().trim().min(2).max(80),
  zone: z.string().trim().min(2).max(80).optional(),
  address: z.string().trim().min(5).max(200),
  stayCategory: z.string().trim().min(2).max(40).default('Hotel'),
  description: z.string().trim().min(5).max(500),
  heroImageUrl: z.string().trim().max(500).optional().default(''),
  checkInTime: z.string().trim().min(3).max(20).optional().default('14:00'),
  checkOutTime: z.string().trim().min(3).max(20).optional().default('11:00'),
  publishedStatus: z.enum(PUBLISHED_STATUSES).optional().default('published'),
  rating: z.coerce.number().min(1).max(5).default(4.7),
  baseAmenities: z.array(z.string().trim().min(1).max(60)).min(1).max(20).default(['Wi-Fi', '24x7 Front Desk']),
  occupancyPricingEnabled: z.boolean().default(true)
});

export const updateHotelSchema = z.object({
  name: z.string().trim().min(3).max(100).optional(),
  city: z.string().trim().min(2).max(80).optional(),
  zone: z.string().trim().min(2).max(80).optional(),
  address: z.string().trim().min(5).max(200).optional(),
  stayCategory: z.string().trim().min(2).max(40).optional(),
  description: z.string().trim().min(5).max(500).optional(),
  heroImageUrl: z.string().trim().max(500).optional(),
  checkInTime: z.string().trim().min(3).max(20).optional(),
  checkOutTime: z.string().trim().min(3).max(20).optional(),
  publishedStatus: z.enum(PUBLISHED_STATUSES).optional(),
  rating: z.coerce.number().min(1).max(5).optional(),
  baseAmenities: z.array(z.string().trim().min(1).max(60)).min(1).max(20).optional(),
  occupancyPricingEnabled: z.boolean().optional()
}).refine((payload) => Object.keys(payload).length > 0, {
  message: 'At least one hotel field is required for update'
});

export const yieldAutopilotSchema = z.object({
  highOccupancyThreshold: z.coerce.number().int().min(35).max(95).default(65),
  surgePercent: z.coerce.number().int().min(0).max(60).default(15),
  lowOccupancyThreshold: z.coerce.number().int().min(5).max(45).default(25),
  discountPercent: z.coerce.number().int().min(0).max(50).default(10),
  minPriceGuard: z.coerce.number().positive().max(500000).optional().nullable(),
  maxPriceGuard: z.coerce.number().positive().max(500000).optional().nullable(),
  enabled: z.boolean().default(true)
});

export const ACTIVITY_EVENT_TYPES = [
  'HOTEL_VIEWED',
  'ROOM_VIEWED',
  'CONCIERGE_MATCHED',
  'BOOKING_CREATED',
  'WAITLIST_JOINED',
  'WAITLIST_PROMOTED',
  'WAITLIST_CLAIMED',
  'EXPRESS_CHECKIN_VERIFIED',
  'BOOKING_CANCELLED'
];

export const activityQuerySchema = z.object({
  hotelId: z.string().trim().max(60).optional(),
  eventType: z.enum(ACTIVITY_EVENT_TYPES).optional(),
  from: isoDateString.optional(),
  to: isoDateString.optional(),
  offset: optionalNumericQuery(z.coerce.number().int().min(0).max(5000)),
  limit: optionalNumericQuery(z.coerce.number().int().min(1).max(200))
});
