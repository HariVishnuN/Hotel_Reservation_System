import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  DATASET_VERSION,
  DEFAULT_DEMO_OWNER_EMAIL,
  DEFAULT_DEMO_OWNER_ID,
  SEED_AUDIT_LOGS,
  SEED_HOTELS,
  SEED_RESERVATIONS,
  SEED_ROOMS,
  SEED_WAITLIST
} from '../data/seedData.js';
import { DEFAULT_YIELD_AUTOPILOT } from '../utils/pricing.js';
import { normalizeHousekeepingStatus } from '../validators/schemas.js';
import { config } from '../config/env.js';
import { datesOverlap } from '../utils/dates.js';
import { withRoomLock } from '../utils/lockManager.js';
import { AppError } from '../utils/errors.js';
import { dispatchWaitlistWebhook } from '../services/waitlistNotifier.js';
import { dispatchOtpEmail, dispatchWaitlistPromotionEmail } from '../services/otpMailer.js';
import { buildExpressCheckIn } from '../utils/expressPass.js';

const DATA_DIR = path.resolve(process.cwd(), '.local-data');
const STORE_PATH = path.join(DATA_DIR, 'store.json');

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, original] = storedHash.split(':');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  const a = Buffer.from(original, 'hex');
  const b = Buffer.from(derived, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function hashOtp(otp) {
  return crypto.createHash('sha256').update(String(otp)).digest('hex');
}

export class LocalEmulatorStore {
  constructor({
    persist = config.localStorePersist,
    otpExpirySeconds = config.otp.expirySeconds,
    otpCooldownSeconds = config.otp.resendCooldownSeconds
  } = {}) {
    this.persist = persist;
    this.otpExpirySeconds = otpExpirySeconds;
    this.otpCooldownSeconds = otpCooldownSeconds;
    this.testOtpMirror = new Map();
    this.state = this.loadInitialState();
  }

  loadInitialState() {
    const now = new Date().toISOString();
    if (this.persist && fs.existsSync(STORE_PATH)) {
      try {
        const raw = fs.readFileSync(STORE_PATH, 'utf8');
        const parsed = JSON.parse(raw);
        if (parsed && parsed.datasetVersion === DATASET_VERSION && Array.isArray(parsed.hotels) && Array.isArray(parsed.rooms)) {
          parsed.savedStays = Array.isArray(parsed.savedStays) ? parsed.savedStays : [];
          parsed.hotelActivityEvents = Array.isArray(parsed.hotelActivityEvents) ? parsed.hotelActivityEvents : [];
          parsed.hotels = parsed.hotels.map((hotel) => ({
            ...hotel,
            heroImageUrl: hotel.heroImageUrl || '',
            checkInTime: hotel.checkInTime || '14:00',
            checkOutTime: hotel.checkOutTime || '11:00',
            publishedStatus: hotel.publishedStatus || 'published',
            ownerId: hotel.ownerId || DEFAULT_DEMO_OWNER_ID,
            ownerEmail: hotel.ownerEmail || DEFAULT_DEMO_OWNER_EMAIL,
            yieldAutopilot: hotel.yieldAutopilot || { ...DEFAULT_YIELD_AUTOPILOT }
          }));
          const ownerLookup = new Map(parsed.hotels.map((h) => [h.hotelId, h.ownerId]));
          parsed.rooms = parsed.rooms.map((room) => ({
            ...room,
            ownerId: room.ownerId || ownerLookup.get(room.hotelId) || DEFAULT_DEMO_OWNER_ID,
            housekeepingStatus: normalizeHousekeepingStatus(room.housekeepingStatus || 'Clean'),
            maintenanceNote: room.maintenanceNote || ''
          }));
          return parsed;
        }
        if (parsed && Array.isArray(parsed.users)) {
          return {
            datasetVersion: DATASET_VERSION,
            hotels: clone(SEED_HOTELS),
            rooms: SEED_ROOMS.map((room) => ({ ...clone(room), createdAt: now, updatedAt: now })),
            reservations: clone(SEED_RESERVATIONS),
            waitlist: clone(SEED_WAITLIST),
            savedStays: Array.isArray(parsed.savedStays) ? parsed.savedStays : [],
            hotelActivityEvents: [],
            auditLogs: clone(SEED_AUDIT_LOGS),
            telemetry: [],
            users: parsed.users
          };
        }
      } catch {
      }
    }

    return {
      datasetVersion: DATASET_VERSION,
      hotels: clone(SEED_HOTELS),
      rooms: SEED_ROOMS.map((room) => ({ ...clone(room), createdAt: now, updatedAt: now })),
      reservations: clone(SEED_RESERVATIONS),
      waitlist: clone(SEED_WAITLIST),
      savedStays: [],
      hotelActivityEvents: [],
      auditLogs: clone(SEED_AUDIT_LOGS),
      telemetry: [],
      users: []
    };
  }

  saveState() {
    if (!this.persist) return;
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const tempPath = `${STORE_PATH}.${process.pid}.tmp`;
    fs.writeFileSync(tempPath, JSON.stringify(this.state, null, 2), 'utf8');
    fs.renameSync(tempPath, STORE_PATH);
  }

  async healthCheck() {
    return {
      mode: 'emulator',
      supabase: {
        connected: false,
        status: 'emulated_postgresql_and_auth',
        latencyMs: 1,
        host: 'local-emulator'
      },
      mongodb: {
        connected: false,
        status: 'emulated_document_inventory',
        latencyMs: 1,
        cluster: 'local-emulator'
      },
      roomsCount: this.state.rooms.length,
      reservationsCount: this.state.reservations.length
    };
  }

  async listHotels(filters = {}) {
    let hotels = [...this.state.hotels];
    if (filters.ownerId) {
      hotels = hotels.filter((h) => h.ownerId === filters.ownerId);
    }
    return clone(hotels);
  }

  async getHotel(hotelId) {
    return clone(this.state.hotels.find((h) => h.hotelId === hotelId) || null);
  }

  async createHotel(payload, owner) {
    const cityTag = (payload.city || 'IND').replace(/[^a-zA-Z]/g, '').slice(0, 3).toUpperCase() || 'IND';
    const catTag = (payload.stayCategory || 'HTL').replace(/[^a-zA-Z]/g, '').slice(0, 3).toUpperCase() || 'HTL';
    const candidateId = payload.code
      ? payload.code.toUpperCase().replace(/[^A-Z0-9-]/g, '-')
      : `${catTag}-${cityTag}-${String(crypto.randomInt(100, 999))}`;
    if (this.state.hotels.some((h) => h.hotelId.toLowerCase() === candidateId.toLowerCase())) {
      throw new AppError(409, `Hotel code ${candidateId} already exists`, 'HOTEL_EXISTS');
    }
    const hotel = {
      hotelId: candidateId,
      name: payload.name,
      stayCategory: payload.stayCategory || 'Hotel',
      city: payload.city,
      zone: payload.zone || payload.city,
      area: payload.area || payload.city,
      landmark: payload.address,
      nearbyLandmarks: payload.address,
      country: 'India',
      address: payload.address,
      description: payload.description,
      heroImageUrl: payload.heroImageUrl || '',
      checkInTime: payload.checkInTime || '14:00',
      checkOutTime: payload.checkOutTime || '11:00',
      publishedStatus: payload.publishedStatus || 'published',
      starRating: Number(payload.rating || 4.7),
      occupancyPricingEnabled: payload.occupancyPricingEnabled !== false,
      baseAmenities: payload.baseAmenities || ['Wi-Fi', '24x7 Front Desk'],
      taxRate: 0.12,
      ownerId: owner.id,
      ownerEmail: owner.email,
      yieldAutopilot: { ...DEFAULT_YIELD_AUTOPILOT },
      createdAt: new Date().toISOString()
    };
    this.state.hotels.push(hotel);
    this.saveState();
    return clone(hotel);
  }

  async updateHotel(hotelId, updates) {
    const hotel = this.state.hotels.find((h) => h.hotelId === hotelId);
    if (!hotel) {
      throw new AppError(404, `Hotel ${hotelId} not found`, 'HOTEL_NOT_FOUND');
    }
    const patch = { ...updates };
    if (patch.rating !== undefined) {
      patch.starRating = Number(patch.rating);
      delete patch.rating;
    }
    if (patch.address !== undefined) {
      patch.landmark = patch.address;
      patch.nearbyLandmarks = patch.address;
    }
    Object.assign(hotel, patch, { updatedAt: new Date().toISOString() });
    for (const room of this.state.rooms) {
      if (room.hotelId === hotelId) {
        room.hotelName = hotel.name;
        room.stayCategory = hotel.stayCategory || 'Hotel';
        room.city = hotel.city;
        room.zone = hotel.zone;
      }
    }
    this.saveState();
    return clone(hotel);
  }

  async deleteHotel(hotelId) {
    const idx = this.state.hotels.findIndex((h) => h.hotelId === hotelId);
    if (idx === -1) {
      throw new AppError(404, `Hotel ${hotelId} not found`, 'HOTEL_NOT_FOUND');
    }
    const activeBooking = this.state.reservations.some(
      (r) => r.hotelId === hotelId && (r.bookingStatus === 'Confirmed' || r.bookingStatus === 'CheckedIn')
    );
    if (activeBooking) {
      throw new AppError(
        409,
        `Cannot delete ${hotelId} while Confirmed or CheckedIn bookings exist.`,
        'HOTEL_HAS_ACTIVE_RESERVATIONS'
      );
    }
    const [removed] = this.state.hotels.splice(idx, 1);
    this.state.rooms = this.state.rooms.filter((r) => r.hotelId !== hotelId);
    this.saveState();
    return clone(removed);
  }

  async updateHotelPricing(hotelId, occupancyPricingEnabled) {
    const hotel = this.state.hotels.find((h) => h.hotelId === hotelId);
    if (!hotel) {
      throw new AppError(404, `Hotel ${hotelId} not found`, 'HOTEL_NOT_FOUND');
    }
    hotel.occupancyPricingEnabled = Boolean(occupancyPricingEnabled);
    this.saveState();
    return clone(hotel);
  }

  async updateYieldAutopilot(hotelId, updates) {
    const hotel = this.state.hotels.find((h) => h.hotelId === hotelId);
    if (!hotel) {
      throw new AppError(404, `Hotel ${hotelId} not found`, 'HOTEL_NOT_FOUND');
    }
    hotel.yieldAutopilot = {
      highOccupancyThreshold: Number(updates.highOccupancyThreshold ?? 65),
      surgePercent: Number(updates.surgePercent ?? 15),
      lowOccupancyThreshold: Number(updates.lowOccupancyThreshold ?? 25),
      discountPercent: Number(updates.discountPercent ?? 10),
      minPriceGuard: updates.minPriceGuard ? Number(updates.minPriceGuard) : null,
      maxPriceGuard: updates.maxPriceGuard ? Number(updates.maxPriceGuard) : null,
      enabled: updates.enabled !== false,
      customized: true,
      updatedAt: new Date().toISOString()
    };
    this.saveState();
    return clone(hotel);
  }

  async listRooms(filters = {}) {
    let rooms = [...this.state.rooms];
    if (Array.isArray(filters.hotelIds)) {
      const allowed = new Set(filters.hotelIds);
      rooms = rooms.filter((r) => allowed.has(r.hotelId));
    }
    if (filters.ownerId) {
      rooms = rooms.filter((r) => r.ownerId === filters.ownerId);
    }
    if (filters.hotelId && filters.hotelId !== 'ALL') {
      rooms = rooms.filter((r) => r.hotelId === filters.hotelId);
    }
    if (filters.roomType && filters.roomType !== 'ALL') {
      rooms = rooms.filter((r) => r.roomType === filters.roomType);
    }
    if (filters.status && filters.status !== 'ALL') {
      rooms = rooms.filter((r) => r.roomStatus === filters.status);
    }
    if (filters.minCapacity) {
      rooms = rooms.filter((r) => r.roomCapacity >= Number(filters.minCapacity));
    }
    if (filters.minPrice !== undefined) {
      rooms = rooms.filter((r) => r.pricePerNight >= Number(filters.minPrice));
    }
    if (filters.maxPrice !== undefined) {
      rooms = rooms.filter((r) => r.pricePerNight <= Number(filters.maxPrice));
    }
    if (Array.isArray(filters.facilities) && filters.facilities.length > 0) {
      rooms = rooms.filter((r) =>
        filters.facilities.every((fac) =>
          r.facilities.some((item) => item.toLowerCase() === fac.toLowerCase())
        )
      );
    }
    return clone(rooms);
  }

  async getRoom(hotelId, roomId) {
    const room = this.state.rooms.find((r) => r.hotelId === hotelId && r.roomId === roomId);
    return room ? clone(room) : null;
  }

  async findRoomsByRoomId(roomId, hotelIds = null) {
    const target = String(roomId || '').toUpperCase();
    const allowed = Array.isArray(hotelIds) ? new Set(hotelIds) : null;
    return clone(
      this.state.rooms.filter(
        (r) => r.roomId.toUpperCase() === target && (!allowed || allowed.has(r.hotelId))
      )
    );
  }

  async createRoom(roomPayload) {
    const hotel = await this.getHotel(roomPayload.hotelId);
    if (!hotel) {
      throw new AppError(404, `Hotel ${roomPayload.hotelId} not found`, 'HOTEL_NOT_FOUND');
    }
    const exists = this.state.rooms.some(
      (r) => r.hotelId === roomPayload.hotelId && r.roomId.toLowerCase() === roomPayload.roomId.toLowerCase()
    );
    if (exists) {
      throw new AppError(409, `Room ${roomPayload.roomId} already exists at ${roomPayload.hotelId}`, 'ROOM_EXISTS');
    }

    const now = new Date().toISOString();
    const doc = {
      ...roomPayload,
      ownerId: hotel.ownerId || DEFAULT_DEMO_OWNER_ID,
      hotelName: hotel.name,
      stayCategory: hotel.stayCategory || 'Hotel',
      zone: hotel.zone,
      city: hotel.city,
      area: hotel.area || '',
      landmark: hotel.landmark || '',
      roomId: roomPayload.roomId.toUpperCase(),
      housekeepingStatus: normalizeHousekeepingStatus(roomPayload.housekeepingStatus || 'Clean'),
      maintenanceNote: roomPayload.maintenanceNote || '',
      pricesPerNight: roomPayload.pricePerNight,
      pricePerNight: roomPayload.pricePerNight,
      effectivePricePerNight: roomPayload.pricePerNight,
      bookedRanges: [],
      version: 1,
      createdAt: now,
      updatedAt: now
    };
    this.state.rooms.push(doc);
    this.saveState();
    return clone(doc);
  }

  async updateRoom(hotelId, roomId, updates) {
    return withRoomLock(`${hotelId}:${roomId}`, async () => {
      const idx = this.state.rooms.findIndex((r) => r.hotelId === hotelId && r.roomId === roomId);
      if (idx === -1) {
        throw new AppError(404, `Room ${roomId} not found at ${hotelId}`, 'ROOM_NOT_FOUND');
      }
      const current = this.state.rooms[idx];
      const nextPrice = updates.pricePerNight ?? updates.pricesPerNight ?? current.pricePerNight;
      const nextHousekeeping = updates.housekeepingStatus
        ? normalizeHousekeepingStatus(updates.housekeepingStatus)
        : current.housekeepingStatus;
      const updated = {
        ...current,
        ...updates,
        housekeepingStatus: nextHousekeeping,
        maintenanceNote: updates.maintenanceNote !== undefined ? updates.maintenanceNote : (current.maintenanceNote || ''),
        pricePerNight: nextPrice,
        pricesPerNight: nextPrice,
        effectivePricePerNight: nextPrice,
        version: (current.version || 1) + 1,
        updatedAt: new Date().toISOString()
      };
      this.state.rooms[idx] = updated;
      this.saveState();
      return clone(updated);
    });
  }

  async deleteRoom(hotelId, roomId) {
    return withRoomLock(`${hotelId}:${roomId}`, async () => {
      const idx = this.state.rooms.findIndex((r) => r.hotelId === hotelId && r.roomId === roomId);
      if (idx === -1) {
        throw new AppError(404, `Room ${roomId} not found at ${hotelId}`, 'ROOM_NOT_FOUND');
      }
      const activeBookings = this.state.reservations.some(
        (res) =>
          res.hotelId === hotelId &&
          res.roomId === roomId &&
          (res.bookingStatus === 'Confirmed' || res.bookingStatus === 'CheckedIn')
      );
      if (activeBookings) {
        throw new AppError(
          409,
          `Cannot delete ${roomId} while Confirmed or CheckedIn reservations exist.`,
          'ROOM_HAS_ACTIVE_RESERVATIONS'
        );
      }
      const [removed] = this.state.rooms.splice(idx, 1);
      this.saveState();
      return clone(removed);
    });
  }

  async listReservations(filters = {}) {
    let items = [...this.state.reservations];
    if (Array.isArray(filters.hotelIds)) {
      const allowed = new Set(filters.hotelIds);
      items = items.filter((r) => allowed.has(r.hotelId));
    }
    if (filters.hotelId && filters.hotelId !== 'ALL') {
      items = items.filter((r) => r.hotelId === filters.hotelId);
    }
    if (filters.userId) {
      items = items.filter((r) => r.userId === filters.userId || r.guestEmail === filters.guestEmail);
    }
    if (filters.bookingStatus && filters.bookingStatus !== 'ALL') {
      items = items.filter((r) => r.bookingStatus === filters.bookingStatus);
    }
    items.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    return clone(items);
  }

  async getReservation(reservationId) {
    const found = this.state.reservations.find((r) => r.reservationId === reservationId);
    return found ? clone(found) : null;
  }

  async createReservationAtomic(payload, options = {}) {
    if (payload.idempotencyKey) {
      const replay = this.state.reservations.find(
        (r) => r.userId === payload.userId && r.idempotencyKey && r.idempotencyKey === payload.idempotencyKey
      );
      if (replay) {
        return { ...clone(replay), idempotentReplay: true };
      }
    }
    return withRoomLock(`${payload.hotelId}:${payload.roomId}`, async (lockWaitMs) => {
      if (payload.idempotencyKey) {
        const replay = this.state.reservations.find(
          (r) => r.userId === payload.userId && r.idempotencyKey && r.idempotencyKey === payload.idempotencyKey
        );
        if (replay) {
          return { ...clone(replay), idempotentReplay: true };
        }
      }
      if (typeof options.onLockAcquired === 'function') {
        options.onLockAcquired(lockWaitMs);
      }
      const room = this.state.rooms.find(
        (r) => r.hotelId === payload.hotelId && r.roomId === payload.roomId
      );
      if (!room) {
        throw new AppError(404, `Room ${payload.roomId} not found at ${payload.hotelId}`, 'ROOM_NOT_FOUND');
      }
      if (room.roomStatus === 'Maintenance') {
        throw new AppError(
          409,
          `Room ${payload.roomId} is currently under Maintenance and cannot be booked.`,
          'ROOM_UNDER_MAINTENANCE'
        );
      }
      if (payload.guestsCount > room.roomCapacity) {
        throw new AppError(
          400,
          `Guest count (${payload.guestsCount}) exceeds room capacity (${room.roomCapacity}).`,
          'CAPACITY_EXCEEDED'
        );
      }

      const conflicting = this.state.reservations.find(
        (res) =>
          res.hotelId === payload.hotelId &&
          res.roomId === payload.roomId &&
          (res.bookingStatus === 'Confirmed' || res.bookingStatus === 'CheckedIn') &&
          datesOverlap(payload.checkInDate, payload.checkOutDate, res.checkInDate, res.checkOutDate)
      ) || (room.bookedRanges || []).find(
        (range) =>
          (range.bookingStatus === 'Confirmed' || range.bookingStatus === 'CheckedIn') &&
          datesOverlap(payload.checkInDate, payload.checkOutDate, range.checkInDate, range.checkOutDate)
      );

      if (conflicting) {
        throw new AppError(
          409,
          `Room ${payload.roomId} is already booked between ${conflicting.checkInDate} and ${conflicting.checkOutDate}. Join the waitlist or choose different dates.`,
          'DATE_OVERLAP_CONFLICT',
          { conflictingDates: { checkInDate: conflicting.checkInDate, checkOutDate: conflicting.checkOutDate } }
        );
      }

      const now = new Date().toISOString();
      const provisional = {
        ...payload,
        bookingStatus: 'Confirmed',
        createdAt: now,
        updatedAt: now
      };
      const record = {
        ...provisional,
        expressCheckIn: buildExpressCheckIn(provisional, room)
      };
      this.state.reservations.unshift(record);

      room.bookedRanges = [
        ...(room.bookedRanges || []),
        {
          reservationId: payload.reservationId,
          checkInDate: payload.checkInDate,
          checkOutDate: payload.checkOutDate,
          bookingStatus: 'Confirmed'
        }
      ];
      if (room.roomStatus === 'Available') {
        room.roomStatus = 'Reserved';
      }
      room.version = (room.version || 1) + 1;
      room.updatedAt = now;

      this.saveState();
      return clone(record);
    });
  }

  async updateReservationStatus(reservationId, nextStatus) {
    const existing = this.state.reservations.find((r) => r.reservationId === reservationId);
    if (!existing) {
      throw new AppError(404, `Reservation ${reservationId} not found`, 'RESERVATION_NOT_FOUND');
    }

    return withRoomLock(`${existing.hotelId}:${existing.roomId}`, async () => {
      const target = this.state.reservations.find((r) => r.reservationId === reservationId);
      const room = this.state.rooms.find((r) => r.hotelId === target.hotelId && r.roomId === target.roomId);
      const now = new Date().toISOString();

      if (nextStatus === 'CheckedIn' && target.bookingStatus !== 'Confirmed') {
        throw new AppError(409, `Only Confirmed reservations can check in (current: ${target.bookingStatus}).`, 'INVALID_TRANSITION');
      }
      if (nextStatus === 'CheckedOut' && target.bookingStatus !== 'CheckedIn') {
        throw new AppError(409, `Only CheckedIn reservations can check out (current: ${target.bookingStatus}).`, 'INVALID_TRANSITION');
      }
      if (nextStatus === 'Cancelled' && (target.bookingStatus === 'CheckedOut' || target.bookingStatus === 'Cancelled')) {
        throw new AppError(409, `Reservation is already ${target.bookingStatus}.`, 'INVALID_TRANSITION');
      }

      if (nextStatus === 'CheckedIn' && room?.roomStatus === 'Maintenance') {
        throw new AppError(
          409,
          `Room ${target.roomId} is under Maintenance and cannot accept check-ins.`,
          'ROOM_UNDER_MAINTENANCE'
        );
      }

      target.bookingStatus = nextStatus;
      target.updatedAt = now;

      let notifiedWaitlist = [];

      if (room) {
        room.bookedRanges = (room.bookedRanges || []).filter(
          (range) => range.reservationId !== target.reservationId
        );
        if (nextStatus === 'CheckedIn') {
          room.roomStatus = 'Occupied';
          room.bookedRanges.push({
            reservationId: target.reservationId,
            checkInDate: target.checkInDate,
            checkOutDate: target.checkOutDate,
            bookingStatus: 'CheckedIn'
          });
        } else if (nextStatus === 'CheckedOut') {
          room.roomStatus = 'Available';
          room.housekeepingStatus = 'Needs Cleaning';
        } else if (nextStatus === 'Cancelled') {
          const hasOtherActive = this.state.reservations.some(
            (r) =>
              r.reservationId !== target.reservationId &&
              r.hotelId === target.hotelId &&
              r.roomId === target.roomId &&
              (r.bookingStatus === 'Confirmed' || r.bookingStatus === 'CheckedIn')
          );
          if (!hasOtherActive && room.roomStatus === 'Reserved') {
            room.roomStatus = 'Available';
          }
        }
        room.version = (room.version || 1) + 1;
        room.updatedAt = now;
      }

      if (nextStatus === 'Cancelled' || nextStatus === 'CheckedOut') {
        if (room && room.roomStatus === 'Available') {
          await this.evaluateSavedStayAlerts(room);
        }
        notifiedWaitlist = await this.notifyMatchingWaitlist({
          hotelId: target.hotelId,
          roomId: target.roomId,
          roomType: target.roomType,
          checkInDate: target.checkInDate,
          checkOutDate: target.checkOutDate,
          triggerAction: nextStatus
        });
      }

      this.saveState();
      return { reservation: clone(target), notifiedWaitlist };
    });
  }

  async deleteSyntheticReservation(reservationId, restoreRoomStatus = 'Available') {
    const existing = this.state.reservations.find((r) => r.reservationId === reservationId);
    if (!existing) return false;
    return withRoomLock(`${existing.hotelId}:${existing.roomId}`, async () => {
      const idx = this.state.reservations.findIndex((r) => r.reservationId === reservationId);
      if (idx === -1) return false;
      this.state.reservations.splice(idx, 1);
      const room = this.state.rooms.find((r) => r.hotelId === existing.hotelId && r.roomId === existing.roomId);
      if (room) {
        room.bookedRanges = (room.bookedRanges || []).filter((range) => range.reservationId !== reservationId);
        const hasOtherActive = this.state.reservations.some(
          (r) =>
            r.hotelId === existing.hotelId &&
            r.roomId === existing.roomId &&
            (r.bookingStatus === 'Confirmed' || r.bookingStatus === 'CheckedIn')
        );
        if (!hasOtherActive && restoreRoomStatus) {
          room.roomStatus = restoreRoomStatus;
        }
        room.updatedAt = new Date().toISOString();
      }
      this.saveState();
      return true;
    });
  }

  async updateExpressCheckIn(reservationId, updates) {
    const target = this.state.reservations.find((r) => r.reservationId === reservationId);
    if (!target) {
      throw new AppError(404, `Reservation ${reservationId} not found`, 'RESERVATION_NOT_FOUND');
    }
    const room = this.state.rooms.find((r) => r.hotelId === target.hotelId && r.roomId === target.roomId);
    const merged = buildExpressCheckIn(target, room, {
      ...(target.expressCheckIn || {}),
      ...updates
    });
    target.expressCheckIn = merged;
    target.updatedAt = new Date().toISOString();
    this.saveState();
    return clone(target);
  }

  async markWaitlistFulfilled(waitlistId, reservationId) {
    const entry = this.state.waitlist.find((w) => w.waitlistId === waitlistId);
    if (!entry) return null;
    entry.status = 'Fulfilled';
    entry.fulfilledReservationId = reservationId;
    entry.fulfilledAt = new Date().toISOString();
    this.saveState();
    return clone(entry);
  }

  async updateReservationDatesAtomic(reservationId, updates) {
    const existing = this.state.reservations.find((r) => r.reservationId === reservationId);
    if (!existing) {
      throw new AppError(404, `Reservation ${reservationId} not found`, 'RESERVATION_NOT_FOUND');
    }
    return withRoomLock(`${existing.hotelId}:${existing.roomId}`, async () => {
      const target = this.state.reservations.find((r) => r.reservationId === reservationId);
      if (target.bookingStatus !== 'Confirmed') {
        throw new AppError(
          409,
          `Only Confirmed reservations can modify dates (current: ${target.bookingStatus}).`,
          'INVALID_TRANSITION'
        );
      }
      const room = this.state.rooms.find((r) => r.hotelId === target.hotelId && r.roomId === target.roomId);
      if (!room) {
        throw new AppError(404, `Room ${target.roomId} not found.`, 'ROOM_NOT_FOUND');
      }
      if (updates.guestsCount > room.roomCapacity) {
        throw new AppError(
          400,
          `Guest count (${updates.guestsCount}) exceeds room capacity (${room.roomCapacity}).`,
          'CAPACITY_EXCEEDED'
        );
      }

      const conflicting = this.state.reservations.find(
        (res) =>
          res.reservationId !== reservationId &&
          res.hotelId === target.hotelId &&
          res.roomId === target.roomId &&
          (res.bookingStatus === 'Confirmed' || res.bookingStatus === 'CheckedIn') &&
          datesOverlap(updates.checkInDate, updates.checkOutDate, res.checkInDate, res.checkOutDate)
      ) || (room.bookedRanges || []).find(
        (range) =>
          range.reservationId !== reservationId &&
          (range.bookingStatus === 'Confirmed' || range.bookingStatus === 'CheckedIn') &&
          datesOverlap(updates.checkInDate, updates.checkOutDate, range.checkInDate, range.checkOutDate)
      );
      if (conflicting) {
        throw new AppError(
          409,
          `Room ${target.roomId} is already reserved between ${conflicting.checkInDate} and ${conflicting.checkOutDate}.`,
          'DATE_OVERLAP_CONFLICT'
        );
      }

      Object.assign(target, updates, { updatedAt: new Date().toISOString() });
      room.bookedRanges = (room.bookedRanges || []).map((range) =>
        range.reservationId === reservationId
          ? { ...range, checkInDate: updates.checkInDate, checkOutDate: updates.checkOutDate }
          : range
      );
      room.version = (room.version || 1) + 1;
      room.updatedAt = target.updatedAt;
      this.saveState();
      return clone(target);
    });
  }

  async listWaitlist(filters = {}) {
    let entries = [...this.state.waitlist];
    if (Array.isArray(filters.hotelIds)) {
      const allowed = new Set(filters.hotelIds);
      entries = entries.filter((w) => allowed.has(w.hotelId));
    }
    if (filters.hotelId && filters.hotelId !== 'ALL') {
      entries = entries.filter((w) => w.hotelId === filters.hotelId);
    }
    if (filters.userId) {
      entries = entries.filter((w) => w.userId === filters.userId || w.guestEmail === filters.guestEmail);
    }
    entries.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    return clone(entries);
  }

  async createWaitlistEntry(entry) {
    const duplicate = this.state.waitlist.find(
      (w) =>
        w.hotelId === entry.hotelId &&
        w.guestEmail === entry.guestEmail &&
        w.status === 'Waiting' &&
        (w.roomId || '') === (entry.roomId || '') &&
        w.checkInDate === entry.checkInDate &&
        w.checkOutDate === entry.checkOutDate
    );
    if (duplicate) {
      return clone(duplicate);
    }
    const created = {
      ...entry,
      status: 'Waiting',
      notificationPayload: null,
      notifiedAt: null,
      createdAt: new Date().toISOString()
    };
    this.state.waitlist.unshift(created);
    this.saveState();
    return clone(created);
  }

  async cancelWaitlistEntry(waitlistId, user) {
    const entry = this.state.waitlist.find((w) => w.waitlistId === waitlistId);
    if (!entry) {
      throw new AppError(404, `Waitlist entry ${waitlistId} not found`, 'WAITLIST_NOT_FOUND');
    }
    if (user.role === 'guest' && entry.userId !== user.id && entry.guestEmail !== user.email) {
      throw new AppError(403, 'You can only cancel your own waitlist requests.', 'FORBIDDEN');
    }
    entry.status = 'Cancelled';
    this.saveState();
    return clone(entry);
  }

  async getWaitlistEntry(waitlistId) {
    const found = this.state.waitlist.find((w) => w.waitlistId === waitlistId);
    return found ? clone(found) : null;
  }

  async notifyMatchingWaitlist({ hotelId, roomId, roomType, checkInDate, checkOutDate, triggerAction }) {
    const matches = this.state.waitlist
      .filter(
        (w) =>
          w.hotelId === hotelId &&
          w.status === 'Waiting' &&
          datesOverlap(w.checkInDate, w.checkOutDate, checkInDate, checkOutDate) &&
          ((w.roomId && w.roomId === roomId) || (!w.roomId && (!w.roomType || w.roomType === roomType)))
      )
      .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

    if (matches.length === 0) {
      return [];
    }

    const entry = matches[0];
    const promotedAt = new Date().toISOString();
    const holdExpiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
    const webhookPayload = await dispatchWaitlistWebhook(entry, {
      roomId,
      roomType,
      triggerAction,
      promotedAt,
      holdExpiresAt
    });
    const emailDelivery = await dispatchWaitlistPromotionEmail({
      email: entry.guestEmail,
      fullName: entry.guestName,
      waitlistId: entry.waitlistId,
      hotelId,
      roomId,
      roomType,
      checkInDate: entry.checkInDate,
      checkOutDate: entry.checkOutDate,
      holdExpiresAt
    });

    entry.status = 'promoted';
    entry.roomId = entry.roomId || roomId;
    entry.promotedAt = promotedAt;
    entry.holdExpiresAt = holdExpiresAt;
    entry.notifiedAt = promotedAt;
    entry.notificationPayload = {
      ...webhookPayload,
      promotedRoomId: roomId,
      emailDelivery
    };

    this.saveState();
    return [clone(entry)];
  }

  async appendAuditLog(log) {
    const entry = {
      id: `aud-${crypto.randomUUID().slice(0, 8)}`,
      ...log,
      createdAt: new Date().toISOString()
    };
    this.state.auditLogs.unshift(entry);
    if (this.state.auditLogs.length > 500) {
      this.state.auditLogs = this.state.auditLogs.slice(0, 500);
    }
    this.saveState();
    return clone(entry);
  }

  async listAuditLogs(filters = {}) {
    let logs = [...this.state.auditLogs];
    if (Array.isArray(filters.hotelIds)) {
      const allowed = new Set(filters.hotelIds);
      logs = logs.filter((l) => l.hotelId && allowed.has(l.hotelId));
    }
    if (filters.hotelId && filters.hotelId !== 'ALL') {
      logs = logs.filter((l) => l.hotelId === filters.hotelId);
    }
    if (filters.action && filters.action !== 'ALL') {
      logs = logs.filter((l) => l.action === filters.action);
    }
    const limit = Math.min(200, Number(filters.limit || 60));
    return clone(logs.slice(0, limit));
  }

  async recordActivityEvent(event) {
    this.state.hotelActivityEvents = this.state.hotelActivityEvents || [];
    const hotel = event.hotelId ? this.state.hotels.find((h) => h.hotelId === event.hotelId) : null;
    const record = {
      id: `evt-${crypto.randomUUID().slice(0, 10)}`,
      hotelId: event.hotelId || '',
      ownerId: event.ownerId || hotel?.ownerId || DEFAULT_DEMO_OWNER_ID,
      roomId: event.roomId || '',
      roomNumber: event.roomNumber || event.roomId || '',
      guestId: event.guestId || '',
      guestName: event.guestName || 'Guest',
      guestEmail: event.guestEmail || '',
      eventType: event.eventType,
      summary: event.summary || '',
      amount: event.amount !== undefined && event.amount !== null ? Number(event.amount) : null,
      createdAt: event.createdAt || new Date().toISOString()
    };
    this.state.hotelActivityEvents.unshift(record);
    if (this.state.hotelActivityEvents.length > 500) {
      this.state.hotelActivityEvents = this.state.hotelActivityEvents.slice(0, 500);
    }
    this.saveState();
    return clone(record);
  }

  async listActivityEvents(filters = {}) {
    this.state.hotelActivityEvents = this.state.hotelActivityEvents || [];
    let events = [...this.state.hotelActivityEvents];
    if (filters.ownerId) {
      events = events.filter((e) => e.ownerId === filters.ownerId);
    }
    if (Array.isArray(filters.hotelIds)) {
      const allowed = new Set(filters.hotelIds);
      events = events.filter((e) => allowed.has(e.hotelId));
    }
    if (filters.hotelId && filters.hotelId !== 'ALL') {
      events = events.filter((e) => e.hotelId === filters.hotelId);
    }
    if (filters.eventType && filters.eventType !== 'ALL') {
      events = events.filter((e) => e.eventType === filters.eventType);
    }
    if (filters.from) {
      const fromMs = Date.parse(`${filters.from}T00:00:00.000Z`);
      if (Number.isFinite(fromMs)) events = events.filter((e) => Date.parse(e.createdAt) >= fromMs);
    }
    if (filters.to) {
      const toMs = Date.parse(`${filters.to}T23:59:59.999Z`);
      if (Number.isFinite(toMs)) events = events.filter((e) => Date.parse(e.createdAt) <= toMs);
    }
    const offset = Math.max(0, Number(filters.offset || 0));
    const limit = Math.min(200, Number(filters.limit || 80));
    return clone(events.slice(offset, offset + limit));
  }

  async recordTelemetry(event) {
    this.state.telemetry.unshift(event);
    if (this.state.telemetry.length > 400) {
      this.state.telemetry = this.state.telemetry.slice(0, 400);
    }
  }

  async listTelemetry(limit = 150) {
    return clone(this.state.telemetry.slice(0, limit));
  }

  async registerEmulatorUser({ email, fullName, password, role = 'guest' }) {
    const normalized = email.toLowerCase();
    const existingIdx = this.state.users.findIndex((u) => u.email.toLowerCase() === normalized);
    if (existingIdx !== -1 && this.state.users[existingIdx].verified) {
      throw new AppError(409, 'A verified account with this email already exists. Please sign in.', 'EMAIL_EXISTS');
    }

    const otpCode = String(crypto.randomInt(100000, 999999));
    const now = Date.now();
    const userRecord = {
      id: existingIdx !== -1 ? this.state.users[existingIdx].id : `usr-${crypto.randomUUID().slice(0, 8)}`,
      email: normalized,
      fullName,
      role,
      passwordHash: hashPassword(password),
      verified: false,
      otpHash: hashOtp(otpCode),
      otpExpiresAt: now + this.otpExpirySeconds * 1000,
      otpResendAfter: now + this.otpCooldownSeconds * 1000,
      otpAttempts: 0
    };

    if (existingIdx !== -1) {
      this.state.users[existingIdx] = userRecord;
    } else {
      this.state.users.push(userRecord);
    }

    this.testOtpMirror.set(normalized, otpCode);
    const mailDelivery = await dispatchOtpEmail({
      email: normalized,
      fullName,
      otpCode,
      role,
      expiresInSeconds: this.otpExpirySeconds
    });

    this.saveState();
    return {
      user: { id: userRecord.id, email: userRecord.email, fullName: userRecord.fullName, role: userRecord.role, verified: false },
      delivered: mailDelivery.delivered,
      deliveryChannel: mailDelivery.channel,
      messageId: mailDelivery.messageId,
      expiresInSeconds: this.otpExpirySeconds,
      resendCooldownSeconds: this.otpCooldownSeconds
    };
  }

  getLastDispatchedOtpForTest(email) {
    return this.testOtpMirror.get(String(email || '').toLowerCase()) || null;
  }

  async verifyEmulatorOtp({ email, token, purpose = 'signup' }) {
    const normalized = email.toLowerCase();
    const user = this.state.users.find((u) => u.email.toLowerCase() === normalized);
    if (!user) {
      throw new AppError(404, 'No account found for this email.', 'USER_NOT_FOUND');
    }
    if (user.verified && purpose === 'signup' && !user.otpHash) {
      throw new AppError(409, 'Email is already verified. Please sign in.', 'ALREADY_VERIFIED');
    }
    if (!user.otpExpiresAt || Date.now() > user.otpExpiresAt) {
      throw new AppError(400, 'Verification OTP has expired. Request a new code.', 'OTP_EXPIRED');
    }
    if ((user.otpAttempts || 0) >= 5) {
      throw new AppError(429, 'Too many failed OTP attempts. Request a fresh OTP code.', 'OTP_MAX_ATTEMPTS');
    }
    if (hashOtp(token) !== user.otpHash) {
      user.otpAttempts = (user.otpAttempts || 0) + 1;
      this.saveState();
      throw new AppError(400, 'Invalid 6-digit OTP code. Please check and try again.', 'INVALID_OTP');
    }

    user.verified = true;
    user.otpHash = null;
    user.otpExpiresAt = null;
    user.otpAttempts = 0;
    this.saveState();

    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
      verified: true
    };
  }

  async sendLoginOtpEmulator({ email }) {
    const normalized = email.toLowerCase();
    const user = this.state.users.find((u) => u.email.toLowerCase() === normalized);
    if (!user) {
      throw new AppError(404, 'No verified account found for this email. Sign up first.', 'USER_NOT_FOUND');
    }
    const now = Date.now();
    if (user.otpResendAfter && now < user.otpResendAfter) {
      const waitSec = Math.ceil((user.otpResendAfter - now) / 1000);
      throw new AppError(
        429,
        `Please wait ${waitSec}s before requesting another OTP.`,
        'OTP_RESEND_COOLDOWN',
        { retryAfterSeconds: waitSec }
      );
    }

    const otpCode = String(crypto.randomInt(100000, 999999));
    user.otpHash = hashOtp(otpCode);
    user.otpExpiresAt = now + this.otpExpirySeconds * 1000;
    user.otpResendAfter = now + this.otpCooldownSeconds * 1000;
    user.otpAttempts = 0;

    this.testOtpMirror.set(normalized, otpCode);
    const mailDelivery = await dispatchOtpEmail({
      email: normalized,
      fullName: user.fullName,
      otpCode,
      role: user.role,
      expiresInSeconds: this.otpExpirySeconds
    });
    this.saveState();
    return {
      otpRequired: true,
      email: normalized,
      delivery: {
        delivered: mailDelivery.delivered,
        channel: mailDelivery.channel,
        recipient: normalized,
        messageId: mailDelivery.messageId
      },
      expiresInSeconds: this.otpExpirySeconds,
      resendCooldownSeconds: this.otpCooldownSeconds
    };
  }

  async resendEmulatorOtp({ email, purpose = 'signup' }) {
    const normalized = email.toLowerCase();
    const user = this.state.users.find((u) => u.email.toLowerCase() === normalized);
    if (!user) {
      throw new AppError(404, 'No account found for this email.', 'USER_NOT_FOUND');
    }
    if (user.verified && purpose !== 'login') {
      throw new AppError(409, 'Account is already verified. Please sign in.', 'ALREADY_VERIFIED');
    }

    const now = Date.now();
    if (user.otpResendAfter && now < user.otpResendAfter) {
      const waitSec = Math.ceil((user.otpResendAfter - now) / 1000);
      throw new AppError(
        429,
        `Please wait ${waitSec}s before requesting another OTP.`,
        'OTP_RESEND_COOLDOWN',
        { retryAfterSeconds: waitSec }
      );
    }

    const otpCode = String(crypto.randomInt(100000, 999999));
    user.otpHash = hashOtp(otpCode);
    user.otpExpiresAt = now + this.otpExpirySeconds * 1000;
    user.otpResendAfter = now + this.otpCooldownSeconds * 1000;
    user.otpAttempts = 0;

    this.testOtpMirror.set(normalized, otpCode);
    const mailDelivery = await dispatchOtpEmail({
      email: normalized,
      fullName: user.fullName,
      otpCode,
      role: user.role,
      expiresInSeconds: this.otpExpirySeconds
    });

    this.saveState();
    return {
      delivered: mailDelivery.delivered,
      deliveryChannel: mailDelivery.channel,
      messageId: mailDelivery.messageId,
      expiresInSeconds: this.otpExpirySeconds,
      resendCooldownSeconds: this.otpCooldownSeconds
    };
  }

  async listSavedStays(userId) {
    this.state.savedStays = this.state.savedStays || [];
    return clone(this.state.savedStays.filter((s) => s.userId === userId));
  }

  async upsertSavedStay(userId, payload) {
    this.state.savedStays = this.state.savedStays || [];
    const idx = this.state.savedStays.findIndex(
      (s) => s.userId === userId && s.hotelId === payload.hotelId && s.roomId === payload.roomId
    );
    const now = new Date().toISOString();
    const record = {
      id: idx !== -1 ? this.state.savedStays[idx].id : `sav-${crypto.randomUUID().slice(0, 8)}`,
      userId,
      hotelId: payload.hotelId,
      roomId: payload.roomId,
      savedPricePerNight: payload.savedPricePerNight,
      targetMaxPrice: payload.targetMaxPrice ?? null,
      alertOnPriceDrop: payload.alertOnPriceDrop !== false,
      alertOnAvailable: payload.alertOnAvailable !== false,
      lastAlertMessage: idx !== -1 ? this.state.savedStays[idx].lastAlertMessage : null,
      alertedAt: idx !== -1 ? this.state.savedStays[idx].alertedAt : null,
      createdAt: idx !== -1 ? this.state.savedStays[idx].createdAt : now
    };
    if (idx !== -1) {
      this.state.savedStays[idx] = record;
    } else {
      this.state.savedStays.unshift(record);
    }
    this.saveState();
    return clone(record);
  }

  async removeSavedStay(userId, hotelId, roomId) {
    this.state.savedStays = (this.state.savedStays || []).filter(
      (s) => !(s.userId === userId && s.hotelId === hotelId && s.roomId === roomId)
    );
    this.saveState();
  }

  async evaluateSavedStayAlerts(updatedRoom) {
    this.state.savedStays = this.state.savedStays || [];
    let changed = false;
    const now = new Date().toISOString();
    for (const entry of this.state.savedStays) {
      if (entry.hotelId !== updatedRoom.hotelId || entry.roomId !== updatedRoom.roomId) continue;
      if (
        entry.alertOnPriceDrop &&
        ((entry.targetMaxPrice && updatedRoom.pricePerNight <= entry.targetMaxPrice) ||
          (entry.savedPricePerNight && updatedRoom.pricePerNight < entry.savedPricePerNight))
      ) {
        entry.lastAlertMessage = `Price dropped to ₹${updatedRoom.pricePerNight}/night!`;
        entry.alertedAt = now;
        changed = true;
      } else if (entry.alertOnAvailable && updatedRoom.roomStatus === 'Available') {
        entry.lastAlertMessage = `Room ${updatedRoom.roomId} is now Available for booking.`;
        entry.alertedAt = now;
        changed = true;
      }
    }
    if (changed) this.saveState();
  }

  async loginEmulatorUser({ email, password }) {
    const normalized = email.toLowerCase();
    const user = this.state.users.find((u) => u.email.toLowerCase() === normalized);
    if (!user || !verifyPassword(password, user.passwordHash)) {
      throw new AppError(401, 'Invalid email or password.', 'INVALID_CREDENTIALS');
    }
    if (!user.verified) {
      throw new AppError(
        403,
        'Email verification pending. Enter the 6-digit OTP sent to your email.',
        'EMAIL_NOT_VERIFIED',
        { email: user.email }
      );
    }
    return { id: user.id, email: user.email, fullName: user.fullName, role: user.role, verified: true };
  }
}
