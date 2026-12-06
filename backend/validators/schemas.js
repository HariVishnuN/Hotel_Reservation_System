import { z } from 'zod';
import { isValidIsoDate } from '../utils/dates.js';

export const ROOM_TYPES = ['Standard', 'Deluxe', 'Executive Suite', 'Family Villa', 'Presidential Suite'];
export const STAY_CATEGORIES = ['Hotel', 'Inn', 'Heritage Hotel'];
export const ROOM_STATUSES = ['Available', 'Reserved', 'Occupied', 'Maintenance'];
export const HOUSEKEEPING_STATUSES = ['Clean', 'Dirty', 'In Progress', 'Inspected'];
export const BOOKING_STATUSES = ['Confirmed', 'CheckedIn', 'CheckedOut', 'Cancelled'];
export const USER_ROLES = ['guest', 'staff', 'admin'];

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
  sortBy: z.enum(['price_asc', 'price_desc', 'capacity_desc', 'room_id']).optional()
});

export const savedStaySchema = z.object({
  hotelId: z.string().trim().min(3).max(40),
  roomId: z.string().trim().min(2).max(30),
  targetMaxPrice: z.coerce.number().positive().max(10000).optional().nullable(),
  alertOnPriceDrop: z.boolean().default(true),
  alertOnAvailable: z.boolean().default(true)
});

export const createRoomSchema = z.object({
  hotelId: z.string().trim().min(3).max(40),
  roomId: z.string().trim().min(2).max(30),
  roomType: z.enum(ROOM_TYPES),
  roomCapacity: z.coerce.number().int().min(1).max(12),
  pricePerNight: z.coerce.number().positive().max(10000),
  roomStatus: z.enum(ROOM_STATUSES).default('Available'),
  housekeepingStatus: z.enum(HOUSEKEEPING_STATUSES).default('Clean'),
  facilities: z.array(z.string().trim().min(1).max(50)).min(1).max(20),
  floor: z.coerce.number().int().min(1).max(100).default(1),
  title: z.string().trim().min(3).max(100),
  description: z.string().trim().min(5).max(500)
});

export const updateRoomSchema = z.object({
  roomType: z.enum(ROOM_TYPES).optional(),
  roomCapacity: z.coerce.number().int().min(1).max(12).optional(),
  pricePerNight: z.coerce.number().positive().max(10000).optional(),
  roomStatus: z.enum(ROOM_STATUSES).optional(),
  housekeepingStatus: z.enum(HOUSEKEEPING_STATUSES).optional(),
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
  specialRequests: z.string().trim().max(500).optional()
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
  role: z.enum(USER_ROLES).default('guest')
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
