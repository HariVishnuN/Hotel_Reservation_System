import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { MongoClient } from 'mongodb';
import { config } from '../config/env.js';
import { AppError } from '../utils/errors.js';
import { withRoomLock } from '../utils/lockManager.js';
import { dispatchOtpEmail, dispatchWaitlistPromotionEmail } from '../services/otpMailer.js';
import { dispatchWaitlistWebhook } from '../services/waitlistNotifier.js';
import { buildExpressCheckIn } from '../utils/expressPass.js';
import { datesOverlap } from '../utils/dates.js';
import { DEFAULT_DEMO_OWNER_EMAIL, DEFAULT_DEMO_OWNER_ID } from '../data/seedData.js';
import { DEFAULT_YIELD_AUTOPILOT } from '../utils/pricing.js';
import { normalizeHousekeepingStatus } from '../validators/schemas.js';

function isSchemaDriftError(error) {
  if (!error) return false;
  const code = String(error.code || '');
  const msg = String(error.message || '');
  return (
    code === '42703' ||
    code === '42P01' ||
    code === 'PGRST204' ||
    code === 'PGRST205' ||
    code === '23514' ||
    /column .* does not exist|schema cache|Could not find the|relation .* does not exist/i.test(msg)
  );
}

function extractMissingColumn(error) {
  const msg = String(error?.message || '');
  const pgrstMatch = msg.match(/Could not find the '([^']+)' column/i);
  if (pgrstMatch) return pgrstMatch[1];
  const pgQuoted = msg.match(/column "([^"]+)"/i);
  if (pgQuoted) return pgQuoted[1];
  const pgDotted = msg.match(/column [a-z0-9_]+\.([a-z0-9_]+) does not exist/i);
  if (pgDotted) return pgDotted[1];
  return null;
}

function mergeReservationMeta(mapped, expressPassOverrides, reservationMetaOverrides) {
  const meta = reservationMetaOverrides?.get(mapped.reservationId);
  const express = expressPassOverrides?.get(mapped.reservationId);
  const merged = meta ? { ...mapped, ...meta } : { ...mapped };
  if (express || meta?.expressCheckIn) {
    merged.expressCheckIn = {
      ...(mapped.expressCheckIn || {}),
      ...(meta?.expressCheckIn || {}),
      ...(express || {})
    };
  }
  return merged;
}

function mapHotelFromDb(row, override = null) {
  const autopilotRaw = row.yield_autopilot && Object.keys(row.yield_autopilot).length > 0
    ? row.yield_autopilot
    : override?.yieldAutopilot || { ...DEFAULT_YIELD_AUTOPILOT };
  return {
    hotelId: row.hotel_id,
    name: row.name,
    stayCategory: override?.stayCategory || row.stay_category || 'Hotel',
    city: row.city,
    zone: row.zone || 'South Zone',
    area: row.area || '',
    landmark: row.landmark || row.nearby_landmarks || '',
    nearbyLandmarks: row.nearby_landmarks || row.landmark || '',
    country: row.country,
    address: row.address,
    description: override?.description || row.description || '',
    heroImageUrl: override?.heroImageUrl || row.hero_image_url || '',
    checkInTime: override?.checkInTime || row.check_in_time || '14:00',
    checkOutTime: override?.checkOutTime || row.check_out_time || '11:00',
    publishedStatus: override?.publishedStatus || row.published_status || 'published',
    baseAmenities: override?.baseAmenities || ['Wi-Fi', '24x7 Front Desk'],
    starRating: Number(row.star_rating),
    occupancyPricingEnabled: Boolean(row.occupancy_pricing_enabled),
    taxRate: Number(row.tax_rate),
    ownerId: row.owner_id || override?.ownerId || DEFAULT_DEMO_OWNER_ID,
    ownerEmail: row.owner_email || override?.ownerEmail || DEFAULT_DEMO_OWNER_EMAIL,
    yieldAutopilot: autopilotRaw
  };
}

function mapReservationFromDb(row) {
  return {
    reservationId: row.reservation_id,
    hotelId: row.hotel_id,
    roomId: row.room_id,
    roomType: row.room_type,
    userId: row.user_id,
    guestName: row.guest_name,
    guestEmail: row.guest_email,
    guestsCount: row.guests_count,
    checkInDate: row.check_in_date,
    checkOutDate: row.check_out_date,
    nights: row.nights,
    basePricePerNight: Number(row.base_price_per_night),
    effectivePricePerNight: Number(row.effective_price_per_night),
    dynamicPricingFactor: Number(row.dynamic_pricing_factor),
    dynamicPricingLabel: row.dynamic_pricing_label,
    roomSubtotal: Number(row.room_subtotal),
    taxesAndFees: Number(row.taxes_and_fees),
    totalAmount: Number(row.total_amount),
    bookingStatus: row.booking_status,
    specialRequests: row.special_requests || '',
    expressCheckIn: row.express_check_in || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function mapWaitlistFromDb(row) {
  const payload = row.notification_payload || null;
  const promotedStatus = payload?.promotionStatus === 'promoted' && row.status === 'Notified'
    ? 'promoted'
    : row.status;
  return {
    waitlistId: row.waitlist_id,
    hotelId: row.hotel_id,
    roomId: row.room_id || payload?.promotedRoomId || null,
    roomType: row.room_type,
    userId: row.user_id,
    guestName: row.guest_name,
    guestEmail: row.guest_email,
    checkInDate: row.check_in_date,
    checkOutDate: row.check_out_date,
    status: promotedStatus,
    notificationPayload: payload,
    promotedAt: row.promoted_at || payload?.promotedAt || null,
    holdExpiresAt: row.hold_expires_at || payload?.holdExpiresAt || null,
    notifiedAt: row.notified_at,
    createdAt: row.created_at
  };
}

export class CloudHybridStore {
  constructor() {
    this.supabaseAdmin = createClient(config.supabase.url, config.supabase.serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
    this.supabaseAnon = createClient(config.supabase.url, config.supabase.anonKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
    this.mongoClient = new MongoClient(config.mongodb.uri, {
      maxPoolSize: 10,
      serverSelectionTimeoutMS: 5000
    });
    this.mongoConnectPromise = null;
    this.pendingOtps = new Map();
    this.expressPassOverrides = new Map();
    this.hotelMetaOverrides = new Map();
    this.reservationMetaOverrides = new Map();
    this.metaHydrated = false;
    this.activityCache = [];
    this.fallbackActivityEvents = [];
    this.idempotencyCache = new Map();
  }

  async getRoomsCollection() {
    if (!this.mongoConnectPromise) {
      this.mongoConnectPromise = this.mongoClient.connect().then(async () => {
        const db = this.mongoClient.db(config.mongodb.dbName);
        const col = db.collection('rooms');
        await col.createIndex({ hotelId: 1, roomId: 1 }, { unique: true });
        return col;
      });
    }
    return this.mongoConnectPromise;
  }

  async healthCheck() {
    const mongoStart = performance.now();
    const col = await this.getRoomsCollection();
    await this.mongoClient.db(config.mongodb.dbName).command({ ping: 1 });
    const roomsCount = await col.countDocuments();
    const mongoLatencyMs = Math.max(1, Math.round(performance.now() - mongoStart));

    const sbStart = performance.now();
    const { count: reservationsCount, error } = await this.supabaseAdmin
      .from('reservations')
      .select('*', { count: 'exact', head: true });
    const supabaseLatencyMs = Math.max(1, Math.round(performance.now() - sbStart));
    if (error) {
      throw new AppError(500, `Supabase health check error: ${error.message}`, 'SUPABASE_ERROR');
    }

    let mongoCluster = 'mongodb-atlas';
    try {
      const hostMatch = config.mongodb.uri.match(/@([^/?]+)/);
      if (hostMatch?.[1]) mongoCluster = hostMatch[1].split(',')[0];
    } catch {
    }

    let supabaseHost = 'supabase-cloud';
    try {
      supabaseHost = new URL(config.supabase.url).hostname;
    } catch {
    }

    return {
      mode: 'cloud',
      supabase: {
        connected: true,
        status: 'online_postgresql_and_auth',
        latencyMs: supabaseLatencyMs,
        host: supabaseHost
      },
      mongodb: {
        connected: true,
        status: 'online_mongodb_atlas',
        latencyMs: mongoLatencyMs,
        cluster: mongoCluster
      },
      roomsCount,
      reservationsCount: reservationsCount || 0
    };
  }

  async ensureHotelMetaHydrated() {
    if (this.metaHydrated) return;
    this.metaHydrated = true;
    const { data } = await this.supabaseAdmin
      .from('audit_logs')
      .select('entity_id, action, metadata')
      .in('action', ['HOTEL_META_SNAPSHOT', 'YIELD_AUTOPILOT_UPDATED'])
      .order('created_at', { ascending: true })
      .limit(200);
    for (const row of data || []) {
      const hotelId = row.entity_id;
      if (!hotelId || !row.metadata) continue;
      const prev = this.hotelMetaOverrides.get(hotelId) || {};
      this.hotelMetaOverrides.set(hotelId, { ...prev, ...row.metadata });
    }
  }

  async listHotels(filters = {}) {
    await this.ensureHotelMetaHydrated().catch(() => {});
    const { data, error } = await this.supabaseAdmin.from('hotels').select('*').order('hotel_id');
    if (error) throw new AppError(500, error.message, 'SUPABASE_ERROR');
    let hotels = (data || []).map((row) => mapHotelFromDb(row, this.hotelMetaOverrides.get(row.hotel_id)));
    if (filters.ownerId) {
      hotels = hotels.filter((h) => h.ownerId === filters.ownerId);
    }
    return hotels;
  }

  async getHotel(hotelId) {
    await this.ensureHotelMetaHydrated().catch(() => {});
    const { data, error } = await this.supabaseAdmin
      .from('hotels')
      .select('*')
      .eq('hotel_id', hotelId)
      .maybeSingle();
    if (error) throw new AppError(500, error.message, 'SUPABASE_ERROR');
    return data ? mapHotelFromDb(data, this.hotelMetaOverrides.get(hotelId)) : null;
  }

  async createHotel(payload, owner) {
    const cityTag = (payload.city || 'IND').replace(/[^a-zA-Z]/g, '').slice(0, 3).toUpperCase() || 'IND';
    const catTag = (payload.stayCategory || 'HTL').replace(/[^a-zA-Z]/g, '').slice(0, 3).toUpperCase() || 'HTL';
    const candidateId = payload.code
      ? payload.code.toUpperCase().replace(/[^A-Z0-9-]/g, '-')
      : `${catTag}-${cityTag}-${String(crypto.randomInt(100, 999))}`;
    const existing = await this.getHotel(candidateId);
    if (existing) {
      throw new AppError(409, `Hotel code ${candidateId} already exists`, 'HOTEL_EXISTS');
    }

    const autopilot = { ...DEFAULT_YIELD_AUTOPILOT };
    const metaPayload = {
      ownerId: owner.id,
      ownerEmail: owner.email,
      yieldAutopilot: autopilot,
      stayCategory: payload.stayCategory || 'Hotel',
      description: payload.description || '',
      heroImageUrl: payload.heroImageUrl || '',
      checkInTime: payload.checkInTime || '14:00',
      checkOutTime: payload.checkOutTime || '11:00',
      publishedStatus: payload.publishedStatus || 'published',
      baseAmenities: payload.baseAmenities || ['Wi-Fi', '24x7 Front Desk']
    };
    this.hotelMetaOverrides.set(candidateId, metaPayload);

    const baseRow = {
      hotel_id: candidateId,
      name: payload.name,
      stay_category: ['Hotel', 'Inn', 'Heritage Hotel'].includes(payload.stayCategory) ? payload.stayCategory : 'Hotel',
      city: payload.city,
      zone: payload.zone || payload.city,
      area: payload.area || payload.city,
      landmark: payload.address,
      nearby_landmarks: payload.address,
      country: 'India',
      address: payload.address,
      star_rating: Number(payload.rating || 4.7),
      occupancy_pricing_enabled: payload.occupancyPricingEnabled !== false,
      tax_rate: 0.12
    };

    let insertRes = await this.supabaseAdmin
      .from('hotels')
      .insert({
        ...baseRow,
        stay_category: payload.stayCategory || 'Hotel',
        owner_id: owner.id,
        owner_email: owner.email,
        hero_image_url: payload.heroImageUrl || '',
        check_in_time: payload.checkInTime || '14:00',
        check_out_time: payload.checkOutTime || '11:00',
        published_status: payload.publishedStatus || 'published',
        yield_autopilot: autopilot
      })
      .select('*')
      .single();

    if (insertRes.error && isSchemaDriftError(insertRes.error)) {
      insertRes = await this.supabaseAdmin
        .from('hotels')
        .insert(baseRow)
        .select('*')
        .single();
    }
    if (insertRes.error) {
      throw new AppError(500, insertRes.error.message, 'SUPABASE_ERROR');
    }

    await this.appendAuditLog({
      actorId: owner.id,
      actorEmail: owner.email,
      actorRole: owner.role,
      action: 'HOTEL_META_SNAPSHOT',
      entityType: 'hotel',
      entityId: candidateId,
      hotelId: candidateId,
      metadata: metaPayload
    });

    return mapHotelFromDb(insertRes.data, metaPayload);
  }

  async updateHotel(hotelId, updates) {
    const existing = await this.getHotel(hotelId);
    if (!existing) throw new AppError(404, `Hotel ${hotelId} not found`, 'HOTEL_NOT_FOUND');

    const prevMeta = this.hotelMetaOverrides.get(hotelId) || {
      ownerId: existing.ownerId,
      ownerEmail: existing.ownerEmail
    };
    const nextMeta = {
      ...prevMeta,
      ...(updates.stayCategory !== undefined ? { stayCategory: updates.stayCategory } : {}),
      ...(updates.description !== undefined ? { description: updates.description } : {}),
      ...(updates.heroImageUrl !== undefined ? { heroImageUrl: updates.heroImageUrl } : {}),
      ...(updates.checkInTime !== undefined ? { checkInTime: updates.checkInTime } : {}),
      ...(updates.checkOutTime !== undefined ? { checkOutTime: updates.checkOutTime } : {}),
      ...(updates.publishedStatus !== undefined ? { publishedStatus: updates.publishedStatus } : {}),
      ...(updates.baseAmenities !== undefined ? { baseAmenities: updates.baseAmenities } : {})
    };
    this.hotelMetaOverrides.set(hotelId, nextMeta);

    const dbPatch = {};
    if (updates.name !== undefined) dbPatch.name = updates.name;
    if (updates.city !== undefined) dbPatch.city = updates.city;
    if (updates.zone !== undefined) dbPatch.zone = updates.zone;
    if (updates.address !== undefined) {
      dbPatch.address = updates.address;
      dbPatch.landmark = updates.address;
      dbPatch.nearby_landmarks = updates.address;
    }
    if (updates.rating !== undefined) dbPatch.star_rating = Number(updates.rating);
    if (updates.occupancyPricingEnabled !== undefined) dbPatch.occupancy_pricing_enabled = Boolean(updates.occupancyPricingEnabled);
    if (updates.stayCategory !== undefined) dbPatch.stay_category = updates.stayCategory;
    if (updates.heroImageUrl !== undefined) dbPatch.hero_image_url = updates.heroImageUrl;
    if (updates.checkInTime !== undefined) dbPatch.check_in_time = updates.checkInTime;
    if (updates.checkOutTime !== undefined) dbPatch.check_out_time = updates.checkOutTime;
    if (updates.publishedStatus !== undefined) dbPatch.published_status = updates.publishedStatus;

    let updatedRow = null;
    if (Object.keys(dbPatch).length > 0) {
      const res = await this.supabaseAdmin.from('hotels').update(dbPatch).eq('hotel_id', hotelId).select('*').maybeSingle();
      if (res.error && isSchemaDriftError(res.error)) {
        const safePatch = { ...dbPatch };
        delete safePatch.hero_image_url;
        delete safePatch.check_in_time;
        delete safePatch.check_out_time;
        delete safePatch.published_status;
        if (safePatch.stay_category && !['Hotel', 'Inn', 'Heritage Hotel'].includes(safePatch.stay_category)) {
          safePatch.stay_category = 'Hotel';
        }
        if (Object.keys(safePatch).length > 0) {
          const retry = await this.supabaseAdmin.from('hotels').update(safePatch).eq('hotel_id', hotelId).select('*').maybeSingle();
          updatedRow = retry.data;
        }
      } else if (res.error) {
        throw new AppError(500, res.error.message, 'SUPABASE_ERROR');
      } else {
        updatedRow = res.data;
      }
    }

    await this.appendAuditLog({
      actorId: existing.ownerId,
      actorEmail: existing.ownerEmail,
      actorRole: 'admin',
      action: 'HOTEL_META_SNAPSHOT',
      entityType: 'hotel',
      entityId: hotelId,
      hotelId,
      metadata: nextMeta
    });

    const merged = updatedRow ? mapHotelFromDb(updatedRow, nextMeta) : { ...existing, ...updates, ...nextMeta };
    const col = await this.getRoomsCollection();
    await col.updateMany(
      { hotelId },
      { $set: { hotelName: merged.name, city: merged.city, zone: merged.zone, stayCategory: merged.stayCategory } }
    );
    return merged;
  }

  async deleteHotel(hotelId) {
    const existing = await this.getHotel(hotelId);
    if (!existing) throw new AppError(404, `Hotel ${hotelId} not found`, 'HOTEL_NOT_FOUND');

    const { data: active } = await this.supabaseAdmin
      .from('reservations')
      .select('reservation_id')
      .eq('hotel_id', hotelId)
      .in('booking_status', ['Confirmed', 'CheckedIn'])
      .limit(1);
    if (active && active.length > 0) {
      throw new AppError(
        409,
        `Cannot delete ${hotelId} while Confirmed or CheckedIn bookings exist.`,
        'HOTEL_HAS_ACTIVE_RESERVATIONS'
      );
    }

    const col = await this.getRoomsCollection();
    await col.deleteMany({ hotelId });
    await this.supabaseAdmin.from('hotels').delete().eq('hotel_id', hotelId);
    this.hotelMetaOverrides.delete(hotelId);
    return existing;
  }

  async updateHotelPricing(hotelId, occupancyPricingEnabled) {
    const { data, error } = await this.supabaseAdmin
      .from('hotels')
      .update({ occupancy_pricing_enabled: Boolean(occupancyPricingEnabled) })
      .eq('hotel_id', hotelId)
      .select('*')
      .maybeSingle();
    if (error) throw new AppError(500, error.message, 'SUPABASE_ERROR');
    if (!data) throw new AppError(404, `Hotel ${hotelId} not found`, 'HOTEL_NOT_FOUND');
    return mapHotelFromDb(data, this.hotelMetaOverrides.get(hotelId));
  }

  async updateYieldAutopilot(hotelId, updates) {
    const existing = await this.getHotel(hotelId);
    if (!existing) throw new AppError(404, `Hotel ${hotelId} not found`, 'HOTEL_NOT_FOUND');

    const nextAutopilot = {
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

    const prevMeta = this.hotelMetaOverrides.get(hotelId) || {
      ownerId: existing.ownerId,
      ownerEmail: existing.ownerEmail
    };
    const nextMeta = { ...prevMeta, yieldAutopilot: nextAutopilot };
    this.hotelMetaOverrides.set(hotelId, nextMeta);

    const { data, error } = await this.supabaseAdmin
      .from('hotels')
      .update({ yield_autopilot: nextAutopilot })
      .eq('hotel_id', hotelId)
      .select('*')
      .maybeSingle();

    if (error && !isSchemaDriftError(error)) {
      throw new AppError(500, error.message, 'SUPABASE_ERROR');
    }

    await this.appendAuditLog({
      actorId: existing.ownerId,
      actorEmail: existing.ownerEmail,
      actorRole: 'admin',
      action: 'YIELD_AUTOPILOT_UPDATED',
      entityType: 'hotel',
      entityId: hotelId,
      hotelId,
      metadata: { yieldAutopilot: nextAutopilot }
    });

    if (data) {
      return mapHotelFromDb(data, nextMeta);
    }
    return { ...existing, yieldAutopilot: nextAutopilot };
  }

  async listRooms(filters = {}) {
    const col = await this.getRoomsCollection();
    const query = {};
    if (Array.isArray(filters.hotelIds)) query.hotelId = { $in: filters.hotelIds };
    else if (filters.hotelId && filters.hotelId !== 'ALL') query.hotelId = filters.hotelId;
    if (filters.ownerId) query.ownerId = filters.ownerId;
    if (filters.roomType && filters.roomType !== 'ALL') query.roomType = filters.roomType;
    if (filters.status && filters.status !== 'ALL') query.roomStatus = filters.status;
    if (filters.minCapacity) query.roomCapacity = { $gte: Number(filters.minCapacity) };
    if (filters.minPrice !== undefined || filters.maxPrice !== undefined) {
      query.pricePerNight = {};
      if (filters.minPrice !== undefined) query.pricePerNight.$gte = Number(filters.minPrice);
      if (filters.maxPrice !== undefined) query.pricePerNight.$lte = Number(filters.maxPrice);
    }
    if (Array.isArray(filters.facilities) && filters.facilities.length > 0) {
      query.facilities = { $all: filters.facilities };
    }
    const docs = await col.find(query, { projection: { _id: 0 } }).toArray();
    return docs;
  }

  async getRoom(hotelId, roomId) {
    const col = await this.getRoomsCollection();
    return col.findOne({ hotelId, roomId }, { projection: { _id: 0 } });
  }

  async findRoomsByRoomId(roomId, hotelIds = null) {
    const col = await this.getRoomsCollection();
    const query = { roomId: String(roomId || '').toUpperCase() };
    if (Array.isArray(hotelIds)) {
      query.hotelId = { $in: hotelIds };
    }
    return col.find(query, { projection: { _id: 0 } }).toArray();
  }

  async createRoom(roomPayload) {
    const hotel = await this.getHotel(roomPayload.hotelId);
    if (!hotel) throw new AppError(404, `Hotel ${roomPayload.hotelId} not found`, 'HOTEL_NOT_FOUND');

    const col = await this.getRoomsCollection();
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
    try {
      await col.insertOne({ ...doc });
      return doc;
    } catch (err) {
      if (err.code === 11000) {
        throw new AppError(409, `Room ${roomPayload.roomId} already exists at ${roomPayload.hotelId}`, 'ROOM_EXISTS');
      }
      throw new AppError(500, err.message, 'MONGODB_ERROR');
    }
  }

  async updateRoom(hotelId, roomId, updates) {
    const col = await this.getRoomsCollection();
    const current = await col.findOne({ hotelId, roomId });
    if (!current) throw new AppError(404, `Room ${roomId} not found at ${hotelId}`, 'ROOM_NOT_FOUND');

    const nextPrice = updates.pricePerNight ?? updates.pricesPerNight ?? current.pricePerNight ?? current.pricesPerNight;
    const nextHousekeeping = updates.housekeepingStatus
      ? normalizeHousekeepingStatus(updates.housekeepingStatus)
      : normalizeHousekeepingStatus(current.housekeepingStatus || 'Clean');
    const result = await col.findOneAndUpdate(
      { hotelId, roomId, version: current.version || 1 },
      {
        $set: {
          ...updates,
          housekeepingStatus: nextHousekeeping,
          maintenanceNote: updates.maintenanceNote !== undefined ? updates.maintenanceNote : (current.maintenanceNote || ''),
          pricePerNight: nextPrice,
          pricesPerNight: nextPrice,
          effectivePricePerNight: nextPrice,
          updatedAt: new Date().toISOString()
        },
        $inc: { version: 1 }
      },
      { returnDocument: 'after', projection: { _id: 0 } }
    );
    if (!result) {
      throw new AppError(409, 'Room record was concurrently modified. Please retry.', 'OPTIMISTIC_LOCK_CONFLICT');
    }
    return result;
  }

  async deleteRoom(hotelId, roomId) {
    const { data: active } = await this.supabaseAdmin
      .from('reservations')
      .select('reservation_id')
      .eq('hotel_id', hotelId)
      .eq('room_id', roomId)
      .in('booking_status', ['Confirmed', 'CheckedIn'])
      .limit(1);

    if (active && active.length > 0) {
      throw new AppError(409, `Cannot delete ${roomId} while Confirmed or CheckedIn reservations exist.`, 'ROOM_HAS_ACTIVE_RESERVATIONS');
    }

    const col = await this.getRoomsCollection();
    const deleted = await col.findOneAndDelete({ hotelId, roomId }, { projection: { _id: 0 } });
    if (!deleted) throw new AppError(404, `Room ${roomId} not found at ${hotelId}`, 'ROOM_NOT_FOUND');
    return deleted;
  }

  async listReservations(filters = {}) {
    let query = this.supabaseAdmin.from('reservations').select('*').order('created_at', { ascending: false });
    if (Array.isArray(filters.hotelIds)) {
      if (filters.hotelIds.length === 0) return [];
      query = query.in('hotel_id', filters.hotelIds);
    } else if (filters.hotelId && filters.hotelId !== 'ALL') {
      query = query.eq('hotel_id', filters.hotelId);
    }
    if (filters.userId) query = query.eq('user_id', filters.userId);
    if (filters.bookingStatus && filters.bookingStatus !== 'ALL') query = query.eq('booking_status', filters.bookingStatus);

    const { data, error } = await query;
    if (error) throw new AppError(500, error.message, 'SUPABASE_ERROR');
    return (data || []).map((row) =>
      mergeReservationMeta(
        mapReservationFromDb(row),
        this.expressPassOverrides,
        this.reservationMetaOverrides
      )
    );
  }

  async getReservation(reservationId) {
    const { data, error } = await this.supabaseAdmin
      .from('reservations')
      .select('*')
      .eq('reservation_id', reservationId)
      .maybeSingle();
    if (error) throw new AppError(500, error.message, 'SUPABASE_ERROR');
    if (!data) return null;
    return mergeReservationMeta(
      mapReservationFromDb(data),
      this.expressPassOverrides,
      this.reservationMetaOverrides
    );
  }

  async insertReservationWithSchemaFallback(payload) {
    const nights = Math.max(
      1,
      Math.round((Date.parse(payload.checkOutDate) - Date.parse(payload.checkInDate)) / (24 * 60 * 60 * 1000))
    );
    const fullRow = {
      reservation_id: payload.reservationId,
      hotel_id: payload.hotelId,
      room_id: payload.roomId,
      room_type: payload.roomType,
      user_id: payload.userId,
      guest_name: payload.guestName,
      guest_email: payload.guestEmail,
      guests_count: payload.guestsCount,
      check_in_date: payload.checkInDate,
      check_out_date: payload.checkOutDate,
      nights,
      base_price_per_night: payload.basePricePerNight,
      effective_price_per_night: payload.effectivePricePerNight,
      dynamic_pricing_factor: payload.dynamicPricingFactor,
      dynamic_pricing_label: payload.dynamicPricingLabel,
      room_subtotal: payload.roomSubtotal,
      taxes_and_fees: payload.taxesAndFees,
      total_amount: payload.totalAmount,
      booking_status: 'Confirmed',
      special_requests: payload.specialRequests || ''
    };
    if (payload.idempotencyKey) fullRow.idempotency_key = payload.idempotencyKey;
    if (payload.subtotalAmount !== undefined) fullRow.subtotal_amount = payload.subtotalAmount;
    if (payload.gstAmount !== undefined) fullRow.gst_amount = payload.gstAmount;
    if (payload.ownerId) fullRow.owner_id = payload.ownerId;
    if (payload.yieldAdjustment !== undefined) fullRow.yield_adjustment = payload.yieldAdjustment;
    if (payload.expressCheckIn) fullRow.express_check_in = payload.expressCheckIn;

    const candidateRow = { ...fullRow };
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const { data, error } = await this.supabaseAdmin
        .from('reservations')
        .insert(candidateRow)
        .select('*')
        .single();
      if (!error) return data;

      if (error.code === '23P01' || error.message?.includes('DATE_OVERLAP_CONFLICT')) {
        throw new AppError(
          409,
          `Room ${payload.roomId} is already reserved for overlapping dates. Join the waitlist or choose another room.`,
          'DATE_OVERLAP_CONFLICT'
        );
      }

      if (isSchemaDriftError(error) || error.code === 'PGRST204' || error.code === '42703') {
        const missingCol = extractMissingColumn(error);
        if (missingCol && Object.prototype.hasOwnProperty.call(candidateRow, missingCol)) {
          delete candidateRow[missingCol];
          continue;
        }
        let strippedAny = false;
        for (const optCol of ['idempotency_key', 'subtotal_amount', 'gst_amount', 'owner_id', 'yield_adjustment', 'express_check_in', 'nights']) {
          if (Object.prototype.hasOwnProperty.call(candidateRow, optCol)) {
            delete candidateRow[optCol];
            strippedAny = true;
          }
        }
        if (strippedAny) continue;
      }

      console.error('[cloudHybridStore.createBooking]', error);
      throw new AppError(500, error.message || 'Failed to insert reservation.', 'SUPABASE_ERROR');
    }

    const err = new Error('Reservation insert exceeded schema-drift retry attempts.');
    console.error('[cloudHybridStore.createBooking]', err);
    throw new AppError(500, err.message, 'SUPABASE_ERROR');
  }

  async createReservationAtomic(payload, options = {}) {
    if (payload.idempotencyKey) {
      const cacheKey = `${payload.userId}:${payload.idempotencyKey}`;
      const cachedId = this.idempotencyCache.get(cacheKey);
      if (cachedId) {
        const existing = await this.getReservation(cachedId).catch(() => null);
        if (existing) return { ...existing, idempotentReplay: true };
      }
      try {
        const { data: existingRow, error: idempErr } = await this.supabaseAdmin
          .from('reservations')
          .select('*')
          .eq('user_id', payload.userId)
          .eq('idempotency_key', payload.idempotencyKey)
          .maybeSingle();
        if (!idempErr && existingRow) {
          return {
            ...mergeReservationMeta(
              mapReservationFromDb(existingRow),
              this.expressPassOverrides,
              this.reservationMetaOverrides
            ),
            idempotentReplay: true
          };
        }
      } catch {
        // Ignore schema drift when idempotency_key column is absent in Supabase
      }
    }

    return withRoomLock(`${payload.hotelId}:${payload.roomId}`, async (lockWaitMs) => {
      try {
        if (typeof options.onLockAcquired === 'function') {
          options.onLockAcquired(lockWaitMs);
        }
        if (payload.idempotencyKey) {
          const cachedId = this.idempotencyCache.get(`${payload.userId}:${payload.idempotencyKey}`);
          if (cachedId) {
            const existing = await this.getReservation(cachedId).catch(() => null);
            if (existing) return { ...existing, idempotentReplay: true };
          }
        }
        const room = await this.getRoom(payload.hotelId, payload.roomId);
        if (!room) throw new AppError(404, `Room ${payload.roomId} not found at ${payload.hotelId}`, 'ROOM_NOT_FOUND');
        if (room.roomStatus === 'Maintenance') {
          throw new AppError(409, `Room ${payload.roomId} is under Maintenance.`, 'ROOM_UNDER_MAINTENANCE');
        }
        if (payload.guestsCount > room.roomCapacity) {
          throw new AppError(400, `Guest count (${payload.guestsCount}) exceeds room capacity (${room.roomCapacity}).`, 'CAPACITY_EXCEEDED');
        }

        let rowData = null;
        const { data, error } = await this.supabaseAdmin.rpc('create_reservation_atomic', {
          p_reservation_id: payload.reservationId,
          p_hotel_id: payload.hotelId,
          p_room_id: payload.roomId,
          p_room_type: payload.roomType,
          p_user_id: payload.userId,
          p_guest_name: payload.guestName,
          p_guest_email: payload.guestEmail,
          p_guests_count: payload.guestsCount,
          p_check_in_date: payload.checkInDate,
          p_check_out_date: payload.checkOutDate,
          p_base_price_per_night: payload.basePricePerNight,
          p_effective_price_per_night: payload.effectivePricePerNight,
          p_dynamic_pricing_factor: payload.dynamicPricingFactor,
          p_dynamic_pricing_label: payload.dynamicPricingLabel,
          p_room_subtotal: payload.roomSubtotal,
          p_taxes_and_fees: payload.taxesAndFees,
          p_total_amount: payload.totalAmount,
          p_special_requests: payload.specialRequests || ''
        });

        if (error) {
          if (error.code === '23P01' || error.message?.includes('DATE_OVERLAP_CONFLICT')) {
            throw new AppError(
              409,
              `Room ${payload.roomId} is already reserved for overlapping dates. Join the waitlist or choose another room.`,
              'DATE_OVERLAP_CONFLICT'
            );
          }
          if (
            isSchemaDriftError(error) ||
            error.code === 'PGRST202' ||
            error.code === '42883' ||
            /create_reservation_atomic/i.test(error.message || '')
          ) {
            rowData = await this.insertReservationWithSchemaFallback(payload);
          } else {
            console.error('[cloudHybridStore.createBooking]', error);
            throw new AppError(500, error.message, 'SUPABASE_ERROR');
          }
        } else {
          rowData = data;
        }

        const nextBookedRanges = [
          ...(room.bookedRanges || []),
          {
            reservationId: payload.reservationId,
            checkInDate: payload.checkInDate,
            checkOutDate: payload.checkOutDate,
            bookingStatus: 'Confirmed'
          }
        ];
        await this.updateRoom(payload.hotelId, payload.roomId, {
          roomStatus: room.roomStatus === 'Available' ? 'Reserved' : room.roomStatus,
          bookedRanges: nextBookedRanges
        }).catch(() => {});

        const mapped = mapReservationFromDb(rowData);
        const extraMeta = {};
        if (payload.idempotencyKey) extraMeta.idempotencyKey = payload.idempotencyKey;
        if (payload.subtotalAmount !== undefined) extraMeta.subtotalAmount = payload.subtotalAmount;
        if (payload.gstAmount !== undefined) extraMeta.gstAmount = payload.gstAmount;
        if (payload.ownerId) extraMeta.ownerId = payload.ownerId;
        if (payload.yieldAdjustment !== undefined) extraMeta.yieldAdjustment = payload.yieldAdjustment;
        if (payload.expressCheckIn) extraMeta.expressCheckIn = payload.expressCheckIn;
        if (Object.keys(extraMeta).length > 0) {
          this.reservationMetaOverrides.set(mapped.reservationId, extraMeta);
        }

        if (payload.idempotencyKey) {
          this.idempotencyCache.set(`${payload.userId}:${payload.idempotencyKey}`, mapped.reservationId);
          try {
            await this.supabaseAdmin
              .from('reservations')
              .update({ idempotency_key: payload.idempotencyKey })
              .eq('reservation_id', mapped.reservationId);
          } catch {
            // Ignore if idempotency_key column does not exist in Supabase schema
          }
        }

        return mergeReservationMeta(mapped, this.expressPassOverrides, this.reservationMetaOverrides);
      } catch (err) {
        if (!(err instanceof AppError)) {
          console.error('[cloudHybridStore.createBooking]', err);
          throw new AppError(500, err.message || 'Internal cloud booking error.', 'SUPABASE_ERROR');
        }
        if (err.statusCode >= 500) {
          console.error('[cloudHybridStore.createBooking]', err);
        }
        throw err;
      }
    });
  }

  async updateReservationStatus(reservationId, nextStatus) {
    const existing = await this.getReservation(reservationId);
    if (!existing) throw new AppError(404, `Reservation ${reservationId} not found`, 'RESERVATION_NOT_FOUND');

    return withRoomLock(`${existing.hotelId}:${existing.roomId}`, async () => {
      if (nextStatus === 'CheckedIn' && existing.bookingStatus !== 'Confirmed') {
        throw new AppError(409, `Only Confirmed reservations can check in (current: ${existing.bookingStatus}).`, 'INVALID_TRANSITION');
      }
      const room = await this.getRoom(existing.hotelId, existing.roomId);
      if (nextStatus === 'CheckedIn' && room?.roomStatus === 'Maintenance') {
        throw new AppError(409, `Room ${existing.roomId} is under Maintenance and cannot accept check-ins.`, 'ROOM_UNDER_MAINTENANCE');
      }
      if (nextStatus === 'CheckedOut' && existing.bookingStatus !== 'CheckedIn') {
        throw new AppError(409, `Only CheckedIn reservations can check out (current: ${existing.bookingStatus}).`, 'INVALID_TRANSITION');
      }
      if (nextStatus === 'Cancelled' && (existing.bookingStatus === 'CheckedOut' || existing.bookingStatus === 'Cancelled')) {
        throw new AppError(409, `Reservation is already ${existing.bookingStatus}.`, 'INVALID_TRANSITION');
      }

      const { data, error } = await this.supabaseAdmin
        .from('reservations')
        .update({ booking_status: nextStatus, updated_at: new Date().toISOString() })
        .eq('reservation_id', reservationId)
        .select('*')
        .single();

      if (error) throw new AppError(500, error.message, 'SUPABASE_ERROR');

      if (room) {
        const filteredRanges = (room.bookedRanges || []).filter(
          (range) => range.reservationId !== reservationId
        );
        if (nextStatus === 'CheckedIn') {
          filteredRanges.push({
            reservationId,
            checkInDate: existing.checkInDate,
            checkOutDate: existing.checkOutDate,
            bookingStatus: 'CheckedIn'
          });
          await this.updateRoom(existing.hotelId, existing.roomId, {
            roomStatus: 'Occupied',
            bookedRanges: filteredRanges
          });
        } else if (nextStatus === 'CheckedOut') {
          const updatedRoom = await this.updateRoom(existing.hotelId, existing.roomId, {
            roomStatus: 'Available',
            housekeepingStatus: 'Needs Cleaning',
            bookedRanges: filteredRanges
          });
          await this.evaluateSavedStayAlerts(updatedRoom);
        } else if (nextStatus === 'Cancelled') {
          let nextRoomStatus = room.roomStatus;
          if (room.roomStatus === 'Reserved') {
            const { data: others } = await this.supabaseAdmin
              .from('reservations')
              .select('reservation_id')
              .eq('hotel_id', existing.hotelId)
              .eq('room_id', existing.roomId)
              .neq('reservation_id', reservationId)
              .in('booking_status', ['Confirmed', 'CheckedIn'])
              .limit(1);
            if (!others || others.length === 0) {
              nextRoomStatus = 'Available';
            }
          }
          const updatedRoom = await this.updateRoom(existing.hotelId, existing.roomId, {
            roomStatus: nextRoomStatus,
            bookedRanges: filteredRanges
          });
          if (updatedRoom.roomStatus === 'Available') {
            await this.evaluateSavedStayAlerts(updatedRoom);
          }
        }
      }

      let notifiedWaitlist = [];
      if (nextStatus === 'Cancelled' || nextStatus === 'CheckedOut') {
        notifiedWaitlist = await this.notifyMatchingWaitlist({
          hotelId: existing.hotelId,
          roomId: existing.roomId,
          roomType: existing.roomType,
          checkInDate: existing.checkInDate,
          checkOutDate: existing.checkOutDate,
          triggerAction: nextStatus
        });
      }

      return { reservation: mapReservationFromDb(data), notifiedWaitlist };
    });
  }

  async deleteSyntheticReservation(reservationId, restoreRoomStatus = 'Available') {
    const existing = await this.getReservation(reservationId);
    if (!existing) return false;
    return withRoomLock(`${existing.hotelId}:${existing.roomId}`, async () => {
      await this.supabaseAdmin.from('reservations').delete().eq('reservation_id', reservationId);
      const room = await this.getRoom(existing.hotelId, existing.roomId);
      if (room) {
        const filteredRanges = (room.bookedRanges || []).filter((range) => range.reservationId !== reservationId);
        const { data: others } = await this.supabaseAdmin
          .from('reservations')
          .select('reservation_id')
          .eq('hotel_id', existing.hotelId)
          .eq('room_id', existing.roomId)
          .in('booking_status', ['Confirmed', 'CheckedIn'])
          .limit(1);
        const nextStatus = (!others || others.length === 0) && restoreRoomStatus ? restoreRoomStatus : room.roomStatus;
        await this.updateRoom(existing.hotelId, existing.roomId, {
          roomStatus: nextStatus,
          bookedRanges: filteredRanges
        }).catch(() => {});
      }
      return true;
    });
  }

  async updateExpressCheckIn(reservationId, updates) {
    const existing = await this.getReservation(reservationId);
    if (!existing) throw new AppError(404, `Reservation ${reservationId} not found`, 'RESERVATION_NOT_FOUND');
    const room = await this.getRoom(existing.hotelId, existing.roomId);
    const prev = this.expressPassOverrides.get(reservationId) || existing.expressCheckIn || {};
    const merged = buildExpressCheckIn(existing, room, { ...prev, ...updates });
    this.expressPassOverrides.set(reservationId, merged);
    await this.supabaseAdmin
      .from('reservations')
      .update({ express_check_in: merged, updated_at: new Date().toISOString() })
      .eq('reservation_id', reservationId)
      .then(() => {}, () => {});
    return { ...existing, expressCheckIn: merged };
  }

  async getWaitlistEntry(waitlistId) {
    const { data, error } = await this.supabaseAdmin
      .from('waitlist_entries')
      .select('*')
      .eq('waitlist_id', waitlistId)
      .maybeSingle();
    if (error) throw new AppError(500, error.message, 'SUPABASE_ERROR');
    return data ? mapWaitlistFromDb(data) : null;
  }

  async markWaitlistFulfilled(waitlistId, reservationId) {
    const { data, error } = await this.supabaseAdmin
      .from('waitlist_entries')
      .update({
        status: 'Fulfilled',
        notification_payload: { fulfilledReservationId: reservationId, fulfilledAt: new Date().toISOString() }
      })
      .eq('waitlist_id', waitlistId)
      .select('*')
      .maybeSingle();
    if (error) throw new AppError(500, error.message, 'SUPABASE_ERROR');
    return data ? mapWaitlistFromDb(data) : null;
  }

  async updateReservationDatesAtomic(reservationId, updates) {
    const existing = await this.getReservation(reservationId);
    if (!existing) throw new AppError(404, `Reservation ${reservationId} not found`, 'RESERVATION_NOT_FOUND');

    return withRoomLock(`${existing.hotelId}:${existing.roomId}`, async () => {
      if (existing.bookingStatus !== 'Confirmed') {
        throw new AppError(409, `Only Confirmed reservations can modify dates (current: ${existing.bookingStatus}).`, 'INVALID_TRANSITION');
      }
      const room = await this.getRoom(existing.hotelId, existing.roomId);
      if (!room) throw new AppError(404, `Room ${existing.roomId} not found.`, 'ROOM_NOT_FOUND');
      if (updates.guestsCount > room.roomCapacity) {
        throw new AppError(400, `Guest count (${updates.guestsCount}) exceeds room capacity (${room.roomCapacity}).`, 'CAPACITY_EXCEEDED');
      }

      const { data, error } = await this.supabaseAdmin.rpc('update_reservation_dates_atomic', {
        p_reservation_id: reservationId,
        p_check_in_date: updates.checkInDate,
        p_check_out_date: updates.checkOutDate,
        p_guests_count: updates.guestsCount,
        p_effective_price_per_night: updates.effectivePricePerNight,
        p_dynamic_pricing_factor: updates.dynamicPricingFactor,
        p_dynamic_pricing_label: updates.dynamicPricingLabel,
        p_room_subtotal: updates.roomSubtotal,
        p_taxes_and_fees: updates.taxesAndFees,
        p_total_amount: updates.totalAmount
      });

      if (error) {
        if (error.code === '23P01' || error.message?.includes('DATE_OVERLAP_CONFLICT')) {
          throw new AppError(409, `Room ${existing.roomId} is already reserved for overlapping dates.`, 'DATE_OVERLAP_CONFLICT');
        }
        throw new AppError(500, error.message, 'SUPABASE_ERROR');
      }
      const nextBookedRanges = (room.bookedRanges || []).map((range) =>
        range.reservationId === reservationId
          ? { ...range, checkInDate: updates.checkInDate, checkOutDate: updates.checkOutDate }
          : range
      );
      await this.updateRoom(existing.hotelId, existing.roomId, { bookedRanges: nextBookedRanges }).catch(() => {});
      return mapReservationFromDb(data);
    });
  }

  async listWaitlist(filters = {}) {
    let query = this.supabaseAdmin.from('waitlist_entries').select('*').order('created_at', { ascending: false });
    if (Array.isArray(filters.hotelIds)) {
      if (filters.hotelIds.length === 0) return [];
      query = query.in('hotel_id', filters.hotelIds);
    } else if (filters.hotelId && filters.hotelId !== 'ALL') {
      query = query.eq('hotel_id', filters.hotelId);
    }
    if (filters.userId) query = query.eq('user_id', filters.userId);
    const { data, error } = await query;
    if (error) throw new AppError(500, error.message, 'SUPABASE_ERROR');
    return (data || []).map(mapWaitlistFromDb);
  }

  async createWaitlistEntry(entry) {
    const { data, error } = await this.supabaseAdmin
      .from('waitlist_entries')
      .insert({
        waitlist_id: entry.waitlistId,
        hotel_id: entry.hotelId,
        room_id: entry.roomId || null,
        room_type: entry.roomType || null,
        user_id: entry.userId,
        guest_name: entry.guestName,
        guest_email: entry.guestEmail,
        check_in_date: entry.checkInDate,
        check_out_date: entry.checkOutDate,
        status: 'Waiting'
      })
      .select('*')
      .single();
    if (error) throw new AppError(500, error.message, 'SUPABASE_ERROR');
    return mapWaitlistFromDb(data);
  }

  async cancelWaitlistEntry(waitlistId, user) {
    const { data: existing } = await this.supabaseAdmin
      .from('waitlist_entries')
      .select('*')
      .eq('waitlist_id', waitlistId)
      .maybeSingle();
    if (!existing) throw new AppError(404, `Waitlist entry ${waitlistId} not found`, 'WAITLIST_NOT_FOUND');
    if (user.role === 'guest' && existing.user_id !== user.id) {
      throw new AppError(403, 'You can only cancel your own waitlist requests.', 'FORBIDDEN');
    }
    const { data, error } = await this.supabaseAdmin
      .from('waitlist_entries')
      .update({ status: 'Cancelled' })
      .eq('waitlist_id', waitlistId)
      .select('*')
      .single();
    if (error) throw new AppError(500, error.message, 'SUPABASE_ERROR');
    return mapWaitlistFromDb(data);
  }

  async notifyMatchingWaitlist({ hotelId, roomId, roomType, checkInDate, checkOutDate, triggerAction }) {
    const { data: candidates } = await this.supabaseAdmin
      .from('waitlist_entries')
      .select('*')
      .eq('hotel_id', hotelId)
      .eq('status', 'Waiting')
      .order('created_at', { ascending: true });

    const matches = (candidates || [])
      .map(mapWaitlistFromDb)
      .filter(
        (w) =>
          datesOverlap(w.checkInDate, w.checkOutDate, checkInDate, checkOutDate) &&
          ((w.roomId && w.roomId === roomId) || (!w.roomId && (!w.roomType || w.roomType === roomType)))
      );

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

    const fullPayload = {
      ...webhookPayload,
      promotedRoomId: roomId,
      promotionStatus: 'promoted',
      promotedAt,
      holdExpiresAt,
      emailDelivery
    };

    let updated = null;
    const primaryAttempt = await this.supabaseAdmin
      .from('waitlist_entries')
      .update({
        status: 'promoted',
        room_id: entry.roomId || roomId,
        promoted_at: promotedAt,
        hold_expires_at: holdExpiresAt,
        notified_at: promotedAt,
        notification_payload: fullPayload
      })
      .eq('waitlist_id', entry.waitlistId)
      .select('*')
      .single();

    if (!primaryAttempt.error && primaryAttempt.data) {
      updated = primaryAttempt.data;
    } else {
      const fallbackAttempt = await this.supabaseAdmin
        .from('waitlist_entries')
        .update({
          status: 'Notified',
          room_id: entry.roomId || roomId,
          notified_at: promotedAt,
          notification_payload: fullPayload
        })
        .eq('waitlist_id', entry.waitlistId)
        .select('*')
        .single();
      updated = fallbackAttempt.data;
    }

    return updated ? [mapWaitlistFromDb(updated)] : [];
  }

  async appendAuditLog(log) {
    const { data, error } = await this.supabaseAdmin
      .from('audit_logs')
      .insert({
        actor_id: log.actorId,
        actor_email: log.actorEmail,
        actor_role: log.actorRole,
        action: log.action,
        entity_type: log.entityType,
        entity_id: log.entityId,
        hotel_id: log.hotelId || null,
        metadata: log.metadata || {},
        ip_address: log.ipAddress || null
      })
      .select('*')
      .single();
    if (error) return { id: `aud-${crypto.randomUUID().slice(0, 8)}`, ...log, createdAt: new Date().toISOString() };
    return {
      id: data.id,
      actorId: data.actor_id,
      actorEmail: data.actor_email,
      actorRole: data.actor_role,
      action: data.action,
      entityType: data.entity_type,
      entityId: data.entity_id,
      hotelId: data.hotel_id,
      metadata: data.metadata,
      ipAddress: data.ip_address,
      createdAt: data.created_at
    };
  }

  async listAuditLogs(filters = {}) {
    let query = this.supabaseAdmin
      .from('audit_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(Math.min(200, Number(filters.limit || 60)));
    if (Array.isArray(filters.hotelIds)) {
      if (filters.hotelIds.length === 0) return [];
      query = query.in('hotel_id', filters.hotelIds);
    } else if (filters.hotelId && filters.hotelId !== 'ALL') {
      query = query.eq('hotel_id', filters.hotelId);
    }
    if (filters.action && filters.action !== 'ALL') query = query.eq('action', filters.action);
    const { data, error } = await query;
    if (error) throw new AppError(500, error.message, 'SUPABASE_ERROR');
    return (data || []).map((row) => ({
      id: row.id,
      actorId: row.actor_id,
      actorEmail: row.actor_email,
      actorRole: row.actor_role,
      action: row.action,
      entityType: row.entity_type,
      entityId: row.entity_id,
      hotelId: row.hotel_id,
      metadata: row.metadata,
      ipAddress: row.ip_address,
      createdAt: row.created_at
    }));
  }

  async recordActivityEvent(event) {
    const hotel = event.hotelId ? await this.getHotel(event.hotelId).catch(() => null) : null;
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

    this.activityCache.unshift(record);
    if (this.activityCache.length > 400) {
      this.activityCache = this.activityCache.slice(0, 400);
    }

    try {
      const { error } = await this.supabaseAdmin.from('hotel_activity_events').insert({
        id: record.id,
        hotel_id: record.hotelId,
        owner_id: record.ownerId,
        room_id: record.roomId,
        room_number: record.roomNumber,
        guest_id: record.guestId,
        guest_name: record.guestName,
        guest_email: record.guestEmail,
        event_type: record.eventType,
        summary: record.summary,
        amount: record.amount,
        created_at: record.createdAt
      });

      if (error) {
        this.fallbackActivityEvents.unshift(record);
        if (this.fallbackActivityEvents.length > 400) {
          this.fallbackActivityEvents = this.fallbackActivityEvents.slice(0, 400);
        }
        if (isSchemaDriftError(error)) {
          await this.appendAuditLog({
            actorId: record.guestId || 'guest',
            actorEmail: record.guestEmail || 'guest@aetherstay.cloud',
            actorRole: 'guest',
            action: 'HOTEL_ACTIVITY_EVENT',
            entityType: 'activity',
            entityId: record.id,
            hotelId: record.hotelId,
            metadata: { activityEvent: record }
          }).catch(() => {});
        }
      }
    } catch (err) {
      console.error('[cloudHybridStore.recordActivityEvent]', err);
      this.fallbackActivityEvents.unshift(record);
      if (this.fallbackActivityEvents.length > 400) {
        this.fallbackActivityEvents = this.fallbackActivityEvents.slice(0, 400);
      }
    }
    return record;
  }

  async listActivityEvents(filters = {}) {
    const merged = new Map();
    const limit = Math.min(200, Number(filters.limit || 80));

    try {
      let query = this.supabaseAdmin
        .from('hotel_activity_events')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(limit);
      if (filters.ownerId) query = query.eq('owner_id', filters.ownerId);
      if (Array.isArray(filters.hotelIds)) {
        if (filters.hotelIds.length === 0) return [];
        query = query.in('hotel_id', filters.hotelIds);
      } else if (filters.hotelId && filters.hotelId !== 'ALL') {
        query = query.eq('hotel_id', filters.hotelId);
      }
      if (filters.eventType && filters.eventType !== 'ALL') {
        query = query.eq('event_type', filters.eventType);
      }

      const { data, error } = await query;
      if (!error && Array.isArray(data)) {
        for (const row of data) {
          merged.set(row.id, {
            id: row.id,
            hotelId: row.hotel_id,
            ownerId: row.owner_id,
            roomId: row.room_id || '',
            roomNumber: row.room_number || row.room_id || '',
            guestId: row.guest_id || '',
            guestName: row.guest_name || 'Guest',
            guestEmail: row.guest_email || '',
            eventType: row.event_type,
            summary: row.summary || '',
            amount: row.amount !== null && row.amount !== undefined ? Number(row.amount) : null,
            createdAt: row.created_at
          });
        }
      } else if (error && isSchemaDriftError(error)) {
        const { data: auditFallback } = await this.supabaseAdmin
          .from('audit_logs')
          .select('metadata')
          .eq('action', 'HOTEL_ACTIVITY_EVENT')
          .order('created_at', { ascending: false })
          .limit(200);
        for (const row of auditFallback || []) {
          const ev = row.metadata?.activityEvent;
          if (ev?.id) merged.set(ev.id, ev);
        }
      }
    } catch (err) {
      console.error('[cloudHybridStore.listActivityEvents]', err);
    }

    for (const fallbackEv of this.fallbackActivityEvents) {
      if (!merged.has(fallbackEv.id)) merged.set(fallbackEv.id, fallbackEv);
    }
    for (const cached of this.activityCache) {
      if (!merged.has(cached.id)) merged.set(cached.id, cached);
    }

    let items = Array.from(merged.values());
    if (filters.ownerId) items = items.filter((e) => e.ownerId === filters.ownerId);
    if (Array.isArray(filters.hotelIds)) {
      const allowed = new Set(filters.hotelIds);
      items = items.filter((e) => allowed.has(e.hotelId));
    }
    if (filters.hotelId && filters.hotelId !== 'ALL') items = items.filter((e) => e.hotelId === filters.hotelId);
    if (filters.eventType && filters.eventType !== 'ALL') items = items.filter((e) => e.eventType === filters.eventType);
    if (filters.from) {
      const fromMs = Date.parse(`${filters.from}T00:00:00.000Z`);
      if (Number.isFinite(fromMs)) items = items.filter((e) => Date.parse(e.createdAt) >= fromMs);
    }
    if (filters.to) {
      const toMs = Date.parse(`${filters.to}T23:59:59.999Z`);
      if (Number.isFinite(toMs)) items = items.filter((e) => Date.parse(e.createdAt) <= toMs);
    }
    items.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    const offset = Math.max(0, Number(filters.offset || 0));
    return items.slice(offset, offset + limit);
  }

  async recordTelemetry(event) {
    await this.supabaseAdmin.from('telemetry_events').insert({
      endpoint: event.endpoint,
      method: event.method,
      status_code: event.statusCode,
      latency_ms: event.latencyMs,
      hotel_id: event.hotelId || null,
      data_layer: event.dataLayer || 'hybrid'
    });
  }

  async listTelemetry(limit = 150) {
    const { data } = await this.supabaseAdmin
      .from('telemetry_events')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(limit);
    return (data || []).map((row) => ({
      endpoint: row.endpoint,
      method: row.method,
      statusCode: row.status_code,
      latencyMs: row.latency_ms,
      hotelId: row.hotel_id,
      dataLayer: row.data_layer,
      createdAt: row.created_at
    }));
  }

  normalizeEmail(email) {
    return String(email || '').trim().toLowerCase();
  }

  async findCloudAccountByEmail(email) {
    const normalizedEmail = this.normalizeEmail(email);
    const { data: profile, error: profileError } = await this.supabaseAdmin
      .from('profiles')
      .select('id, email, full_name, role')
      .ilike('email', normalizedEmail)
      .maybeSingle();
    if (profileError) {
      throw new AppError(500, profileError.message || 'Unable to query user profile.', 'SUPABASE_ERROR');
    }

    let authUser = null;
    if (profile?.id) {
      const { data: userLookup, error: lookupError } = await this.supabaseAdmin.auth.admin.getUserById(profile.id);
      if (lookupError) {
        throw new AppError(500, lookupError.message || 'Unable to query Supabase user.', 'SUPABASE_AUTH_ERROR');
      }
      authUser = userLookup?.user || null;
    } else {
      let page = 1;
      while (!authUser) {
        const { data: listData, error: listError } = await this.supabaseAdmin.auth.admin.listUsers({
          page,
          perPage: 1000
        });
        if (listError) {
          throw new AppError(500, listError.message || 'Unable to query Supabase users.', 'SUPABASE_AUTH_ERROR');
        }
        const users = listData?.users || [];
        authUser = users.find((u) => this.normalizeEmail(u.email) === normalizedEmail) || null;
        if (authUser || users.length < 1000) break;
        page += 1;
      }
    }

    const isConfirmed = Boolean(authUser?.email_confirmed_at || authUser?.confirmed_at);
    return { normalizedEmail, profile: profile || null, authUser, isConfirmed };
  }

  async issueAndSendCloudOtp({ email, userId, purpose, password = null, fullName, role = 'guest' }) {
    const normalizedEmail = this.normalizeEmail(email);
    const code = String(crypto.randomInt(100000, 1000000));
    const now = Date.now();
    this.pendingOtps.set(normalizedEmail, {
      userId,
      code,
      purpose,
      password,
      fullName,
      role,
      expiresAt: now + config.otp.expirySeconds * 1000,
      resendAvailableAt: now + config.otp.resendCooldownSeconds * 1000,
      attempts: 0
    });

    const delivery = await dispatchOtpEmail({
      email: normalizedEmail,
      fullName,
      otpCode: code,
      role,
      expiresInSeconds: config.otp.expirySeconds
    });

    if (!delivery.delivered) {
      this.pendingOtps.delete(normalizedEmail);
      throw new AppError(502, delivery.error || 'Failed to send OTP email.', 'OTP_DELIVERY_FAILED');
    }

    return delivery;
  }

  async signupCloudUser({ email, password, fullName, role = 'guest' }) {
    const { normalizedEmail, profile, authUser, isConfirmed } = await this.findCloudAccountByEmail(email);
    if (isConfirmed) {
      throw new AppError(409, 'An account with this email already exists. Please sign in.', 'EMAIL_EXISTS');
    }

    let userId = authUser?.id || profile?.id || null;
    if (userId) {
      const { error: updateError } = await this.supabaseAdmin.auth.admin.updateUserById(userId, {
        email_confirm: false,
        password,
        user_metadata: { full_name: fullName, role }
      });
      if (updateError) {
        throw new AppError(400, updateError.message || 'Unable to prepare signup account.', 'SIGNUP_FAILED');
      }
    } else {
      const { data: created, error: createError } = await this.supabaseAdmin.auth.admin.createUser({
        email: normalizedEmail,
        password,
        email_confirm: false,
        user_metadata: { full_name: fullName, role }
      });
      if (createError || !created?.user) {
        throw new AppError(400, createError?.message || 'Unable to create account.', 'SIGNUP_FAILED');
      }
      userId = created.user.id;
    }

    const delivery = await this.issueAndSendCloudOtp({
      email: normalizedEmail,
      userId,
      purpose: 'signup',
      password,
      fullName,
      role
    });

    return {
      user: { id: userId, email: normalizedEmail, fullName, role, verified: false },
      accessToken: null,
      otpRequired: true,
      delivery,
      expiresInSeconds: config.otp.expirySeconds,
      resendCooldownSeconds: config.otp.resendCooldownSeconds
    };
  }

  async sendLoginOtpCloud({ email }) {
    const { normalizedEmail, profile, authUser } = await this.findCloudAccountByEmail(email);
    if (!authUser && !profile) {
      throw new AppError(404, 'No account found with this email. Please sign up first.', 'USER_NOT_FOUND');
    }

    const existing = this.pendingOtps.get(normalizedEmail);
    const now = Date.now();
    if (existing?.purpose === 'login' && existing.resendAvailableAt && now < existing.resendAvailableAt) {
      const waitSec = Math.ceil((existing.resendAvailableAt - now) / 1000);
      throw new AppError(429, `Please wait ${waitSec}s before requesting another OTP.`, 'OTP_RESEND_COOLDOWN', {
        retryAfterSeconds: waitSec
      });
    }

    const userId = authUser?.id || profile.id;
    const roleCandidate = profile?.role || authUser?.user_metadata?.role;
    const role = ['guest', 'staff', 'admin'].includes(roleCandidate) ? roleCandidate : 'guest';
    const fullName = profile?.full_name || authUser?.user_metadata?.full_name || normalizedEmail.split('@')[0];

    const delivery = await this.issueAndSendCloudOtp({
      email: normalizedEmail,
      userId,
      purpose: 'login',
      password: null,
      fullName,
      role
    });

    return {
      otpRequired: true,
      email: normalizedEmail,
      delivery,
      expiresInSeconds: config.otp.expirySeconds,
      resendCooldownSeconds: config.otp.resendCooldownSeconds
    };
  }

  async verifyCloudOtp({ email, token, purpose = 'signup' }) {
    const normalizedEmail = this.normalizeEmail(email);
    const pending = this.pendingOtps.get(normalizedEmail);
    if (!pending) {
      throw new AppError(400, 'Invalid or expired 6-digit OTP code.', 'INVALID_OTP');
    }
    if (Date.now() > pending.expiresAt) {
      this.pendingOtps.delete(normalizedEmail);
      throw new AppError(400, 'Invalid or expired 6-digit OTP code.', 'INVALID_OTP');
    }
    if ((pending.attempts || 0) >= 5) {
      throw new AppError(429, 'Too many failed OTP attempts. Request a fresh OTP code.', 'OTP_MAX_ATTEMPTS');
    }
    if (String(token).trim() !== pending.code) {
      pending.attempts = (pending.attempts || 0) + 1;
      throw new AppError(400, 'Invalid or expired 6-digit OTP code.', 'INVALID_OTP');
    }

    let userId = pending.userId;
    let profile = null;
    let authUser = null;
    if (!userId || pending.purpose === 'login') {
      const found = await this.findCloudAccountByEmail(normalizedEmail);
      profile = found.profile;
      authUser = found.authUser;
      userId = userId || authUser?.id || profile?.id;
    } else {
      const { data: existingProfile } = await this.supabaseAdmin
        .from('profiles')
        .select('id, email, full_name, role')
        .eq('id', userId)
        .maybeSingle();
      profile = existingProfile || null;
    }

    if (!userId) {
      throw new AppError(404, 'No account found with this email. Please sign up first.', 'USER_NOT_FOUND');
    }

    const metaRole = ['guest', 'staff', 'admin'].includes(pending.role)
      ? pending.role
      : (['guest', 'staff', 'admin'].includes(authUser?.user_metadata?.role) ? authUser.user_metadata.role : 'guest');
    const assignedRole = pending.purpose === 'login' ? (profile?.role || metaRole) : metaRole;
    const fullName = pending.fullName || profile?.full_name || authUser?.user_metadata?.full_name || normalizedEmail.split('@')[0];
    const authPassword = pending.password || `${crypto.randomBytes(24).toString('base64url')}A1!`;

    const { error: updateError } = await this.supabaseAdmin.auth.admin.updateUserById(userId, {
      email_confirm: true,
      ...(pending.password ? { password: pending.password } : { password: authPassword }),
      user_metadata: { full_name: fullName, role: assignedRole }
    });
    if (updateError) {
      throw new AppError(500, updateError.message || 'Unable to confirm user account.', 'USER_CONFIRM_FAILED');
    }

    const { error: upsertError } = await this.supabaseAdmin
      .from('profiles')
      .upsert({
        id: userId,
        email: normalizedEmail,
        full_name: fullName,
        role: assignedRole
      });
    if (upsertError) {
      throw new AppError(500, upsertError.message || 'Unable to sync user profile.', 'SUPABASE_ERROR');
    }

    const { data: sessionData, error: signInError } = await this.supabaseAnon.auth.signInWithPassword({
      email: normalizedEmail,
      password: authPassword
    });
    if (signInError || !sessionData?.session?.access_token) {
      throw new AppError(500, signInError?.message || 'Unable to create session token.', 'SESSION_ERROR');
    }

    this.pendingOtps.delete(normalizedEmail);

    return {
      user: {
        id: userId,
        email: normalizedEmail,
        fullName,
        role: assignedRole,
        verified: true
      },
      accessToken: sessionData.session.access_token
    };
  }

  async resendCloudOtp({ email, purpose = 'signup' }) {
    const normalizedEmail = this.normalizeEmail(email);
    const existing = this.pendingOtps.get(normalizedEmail);
    const now = Date.now();
    if (existing?.resendAvailableAt && now < existing.resendAvailableAt) {
      const waitSec = Math.ceil((existing.resendAvailableAt - now) / 1000);
      throw new AppError(429, `Please wait ${waitSec}s before requesting another OTP.`, 'OTP_RESEND_COOLDOWN', {
        retryAfterSeconds: waitSec
      });
    }

    let userId = existing?.userId || null;
    let password = existing?.password ?? null;
    let fullName = existing?.fullName || '';
    let role = existing?.role || '';

    if (!userId || !fullName || !role) {
      const found = await this.findCloudAccountByEmail(normalizedEmail);
      if (!found.authUser && !found.profile) {
        throw new AppError(404, 'No account found with this email. Please sign up first.', 'USER_NOT_FOUND');
      }
      if (purpose !== 'login' && found.isConfirmed) {
        throw new AppError(409, 'Account is already verified. Please sign in.', 'ALREADY_VERIFIED');
      }
      userId = userId || found.authUser?.id || found.profile?.id;
      fullName = fullName || found.profile?.full_name || found.authUser?.user_metadata?.full_name || normalizedEmail.split('@')[0];
      const roleCandidate = found.profile?.role || found.authUser?.user_metadata?.role;
      role = role || (['guest', 'staff', 'admin'].includes(roleCandidate) ? roleCandidate : 'guest');
    }

    const resolvedPurpose = purpose === 'login' ? 'login' : (existing?.purpose || purpose || 'signup');
    const delivery = await this.issueAndSendCloudOtp({
      email: normalizedEmail,
      userId,
      purpose: resolvedPurpose,
      password: resolvedPurpose === 'login' ? null : password,
      fullName,
      role
    });

    return {
      delivery,
      expiresInSeconds: config.otp.expirySeconds,
      resendCooldownSeconds: config.otp.resendCooldownSeconds
    };
  }

  async loginCloudUser({ email, password }) {
    const { data, error } = await this.supabaseAnon.auth.signInWithPassword({ email, password });
    if (error) {
      if (error.message?.toLowerCase().includes('email not confirmed')) {
        throw new AppError(403, 'Email OTP verification is required before signing in.', 'EMAIL_NOT_VERIFIED', { email });
      }
      throw new AppError(401, error.message || 'Invalid credentials.', 'INVALID_CREDENTIALS');
    }
    if (!data?.session) {
      throw new AppError(401, 'Invalid credentials.', 'INVALID_CREDENTIALS');
    }
    const { data: profile } = await this.supabaseAdmin
      .from('profiles')
      .select('id, email, full_name, role')
      .eq('id', data.user.id)
      .maybeSingle();
    return {
      user: {
        id: data.user.id,
        email: profile?.email || data.user.email,
        fullName: profile?.full_name || data.user.user_metadata?.full_name || email.split('@')[0],
        role: profile?.role || 'guest',
        verified: true
      },
      accessToken: data.session.access_token
    };
  }

  async listSavedStays(userId) {
    const { data, error } = await this.supabaseAdmin
      .from('saved_stays')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });
    if (error) throw new AppError(500, error.message, 'SUPABASE_ERROR');
    return (data || []).map((row) => ({
      id: row.id,
      userId: row.user_id,
      hotelId: row.hotel_id,
      roomId: row.room_id,
      targetMaxPrice: row.target_max_price ? Number(row.target_max_price) : null,
      alertOnPriceDrop: Boolean(row.alert_on_price_drop),
      alertOnAvailable: Boolean(row.alert_on_available),
      lastAlertMessage: row.last_alert_message,
      alertedAt: row.alerted_at,
      createdAt: row.created_at
    }));
  }

  async upsertSavedStay(userId, payload) {
    const { data, error } = await this.supabaseAdmin
      .from('saved_stays')
      .upsert(
        {
          user_id: userId,
          hotel_id: payload.hotelId,
          room_id: payload.roomId,
          target_max_price: payload.targetMaxPrice ?? null,
          alert_on_price_drop: payload.alertOnPriceDrop !== false,
          alert_on_available: payload.alertOnAvailable !== false
        },
        { onConflict: 'user_id,hotel_id,room_id' }
      )
      .select('*')
      .single();
    if (error) throw new AppError(500, error.message, 'SUPABASE_ERROR');
    return {
      id: data.id,
      userId: data.user_id,
      hotelId: data.hotel_id,
      roomId: data.room_id,
      targetMaxPrice: data.target_max_price ? Number(data.target_max_price) : null,
      alertOnPriceDrop: Boolean(data.alert_on_price_drop),
      alertOnAvailable: Boolean(data.alert_on_available),
      lastAlertMessage: data.last_alert_message,
      alertedAt: data.alerted_at,
      createdAt: data.created_at
    };
  }

  async removeSavedStay(userId, hotelId, roomId) {
    const { error } = await this.supabaseAdmin
      .from('saved_stays')
      .delete()
      .eq('user_id', userId)
      .eq('hotel_id', hotelId)
      .eq('room_id', roomId);
    if (error) throw new AppError(500, error.message, 'SUPABASE_ERROR');
  }

  async evaluateSavedStayAlerts(updatedRoom) {
    const { data: candidates } = await this.supabaseAdmin
      .from('saved_stays')
      .select('*')
      .eq('hotel_id', updatedRoom.hotelId)
      .eq('room_id', updatedRoom.roomId);

    for (const entry of candidates || []) {
      let msg = null;
      if (entry.alert_on_price_drop && entry.target_max_price && updatedRoom.pricePerNight <= Number(entry.target_max_price)) {
        msg = `Price dropped to ₹${updatedRoom.pricePerNight}/night!`;
      } else if (entry.alert_on_available && updatedRoom.roomStatus === 'Available') {
        msg = `Room ${updatedRoom.roomId} is now Available for booking.`;
      }
      if (msg) {
        await this.supabaseAdmin
          .from('saved_stays')
          .update({ last_alert_message: msg, alerted_at: new Date().toISOString() })
          .eq('id', entry.id);
      }
    }
  }
}
