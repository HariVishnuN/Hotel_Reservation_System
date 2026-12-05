import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { MongoClient } from 'mongodb';
import { config } from '../config/env.js';
import { AppError } from '../utils/errors.js';
import { withRoomLock } from '../utils/lockManager.js';
import { dispatchWaitlistWebhook } from '../services/waitlistNotifier.js';
import { datesOverlap } from '../utils/dates.js';

function mapHotelFromDb(row) {
  return {
    hotelId: row.hotel_id,
    name: row.name,
    stayCategory: row.stay_category || 'Hotel',
    city: row.city,
    zone: row.zone || 'South Zone',
    area: row.area || '',
    landmark: row.landmark || row.nearby_landmarks || '',
    nearbyLandmarks: row.nearby_landmarks || row.landmark || '',
    country: row.country,
    address: row.address,
    starRating: Number(row.star_rating),
    occupancyPricingEnabled: Boolean(row.occupancy_pricing_enabled),
    taxRate: Number(row.tax_rate)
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
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function mapWaitlistFromDb(row) {
  return {
    waitlistId: row.waitlist_id,
    hotelId: row.hotel_id,
    roomId: row.room_id,
    roomType: row.room_type,
    userId: row.user_id,
    guestName: row.guest_name,
    guestEmail: row.guest_email,
    checkInDate: row.check_in_date,
    checkOutDate: row.check_out_date,
    status: row.status,
    notificationPayload: row.notification_payload,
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

  async listHotels() {
    const { data, error } = await this.supabaseAdmin.from('hotels').select('*').order('hotel_id');
    if (error) throw new AppError(500, error.message, 'SUPABASE_ERROR');
    return (data || []).map(mapHotelFromDb);
  }

  async getHotel(hotelId) {
    const { data, error } = await this.supabaseAdmin
      .from('hotels')
      .select('*')
      .eq('hotel_id', hotelId)
      .maybeSingle();
    if (error) throw new AppError(500, error.message, 'SUPABASE_ERROR');
    return data ? mapHotelFromDb(data) : null;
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
    return mapHotelFromDb(data);
  }

  async listRooms(filters = {}) {
    const col = await this.getRoomsCollection();
    const query = {};
    if (filters.hotelId && filters.hotelId !== 'ALL') query.hotelId = filters.hotelId;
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

  async createRoom(roomPayload) {
    const hotel = await this.getHotel(roomPayload.hotelId);
    if (!hotel) throw new AppError(404, `Hotel ${roomPayload.hotelId} not found`, 'HOTEL_NOT_FOUND');

    const col = await this.getRoomsCollection();
    const now = new Date().toISOString();
    const doc = {
      ...roomPayload,
      hotelName: hotel.name,
      stayCategory: hotel.stayCategory || 'Hotel',
      zone: hotel.zone,
      city: hotel.city,
      area: hotel.area || '',
      landmark: hotel.landmark || '',
      roomId: roomPayload.roomId.toUpperCase(),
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
    const result = await col.findOneAndUpdate(
      { hotelId, roomId, version: current.version || 1 },
      {
        $set: {
          ...updates,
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
    if (filters.hotelId && filters.hotelId !== 'ALL') query = query.eq('hotel_id', filters.hotelId);
    if (filters.userId) query = query.eq('user_id', filters.userId);
    if (filters.bookingStatus && filters.bookingStatus !== 'ALL') query = query.eq('booking_status', filters.bookingStatus);

    const { data, error } = await query;
    if (error) throw new AppError(500, error.message, 'SUPABASE_ERROR');
    return (data || []).map(mapReservationFromDb);
  }

  async getReservation(reservationId) {
    const { data, error } = await this.supabaseAdmin
      .from('reservations')
      .select('*')
      .eq('reservation_id', reservationId)
      .maybeSingle();
    if (error) throw new AppError(500, error.message, 'SUPABASE_ERROR');
    return data ? mapReservationFromDb(data) : null;
  }

  async createReservationAtomic(payload) {
    return withRoomLock(`${payload.hotelId}:${payload.roomId}`, async () => {
      const room = await this.getRoom(payload.hotelId, payload.roomId);
      if (!room) throw new AppError(404, `Room ${payload.roomId} not found at ${payload.hotelId}`, 'ROOM_NOT_FOUND');
      if (room.roomStatus === 'Maintenance') {
        throw new AppError(409, `Room ${payload.roomId} is under Maintenance.`, 'ROOM_UNDER_MAINTENANCE');
      }
      if (payload.guestsCount > room.roomCapacity) {
        throw new AppError(400, `Guest count (${payload.guestsCount}) exceeds room capacity (${room.roomCapacity}).`, 'CAPACITY_EXCEEDED');
      }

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
        throw new AppError(500, error.message, 'SUPABASE_ERROR');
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

      return mapReservationFromDb(data);
    });
  }

  async updateReservationStatus(reservationId, nextStatus) {
    const existing = await this.getReservation(reservationId);
    if (!existing) throw new AppError(404, `Reservation ${reservationId} not found`, 'RESERVATION_NOT_FOUND');

    return withRoomLock(`${existing.hotelId}:${existing.roomId}`, async () => {
      if (nextStatus === 'CheckedIn' && existing.bookingStatus !== 'Confirmed') {
        throw new AppError(409, `Only Confirmed reservations can check in (current: ${existing.bookingStatus}).`, 'INVALID_TRANSITION');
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

      const room = await this.getRoom(existing.hotelId, existing.roomId);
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
            housekeepingStatus: 'Dirty',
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
    if (filters.hotelId && filters.hotelId !== 'ALL') query = query.eq('hotel_id', filters.hotelId);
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
      .eq('status', 'Waiting');

    const matches = (candidates || [])
      .map(mapWaitlistFromDb)
      .filter(
        (w) =>
          datesOverlap(w.checkInDate, w.checkOutDate, checkInDate, checkOutDate) &&
          ((w.roomId && w.roomId === roomId) || (!w.roomId && (!w.roomType || w.roomType === roomType)))
      );

    const notified = [];
    for (const entry of matches) {
      const payload = await dispatchWaitlistWebhook(entry, { roomId, roomType, triggerAction });
      const { data: updated } = await this.supabaseAdmin
        .from('waitlist_entries')
        .update({
          status: 'Notified',
          notified_at: payload.notifiedAt,
          notification_payload: payload
        })
        .eq('waitlist_id', entry.waitlistId)
        .select('*')
        .single();
      if (updated) notified.push(mapWaitlistFromDb(updated));
    }
    return notified;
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
    if (filters.hotelId && filters.hotelId !== 'ALL') query = query.eq('hotel_id', filters.hotelId);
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

  async signupCloudUser({ email, password, fullName, role = 'guest' }) {
    const { data, error } = await this.supabaseAnon.auth.signUp({
      email,
      password,
      options: { data: { full_name: fullName, role } }
    });
    if (error) throw new AppError(400, error.message, 'SIGNUP_FAILED');
    if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      throw new AppError(409, 'An account with this email already exists. Please sign in.', 'EMAIL_EXISTS');
    }
    return {
      user: data.user
        ? { id: data.user.id, email: data.user.email, fullName, role, verified: Boolean(data.session) }
        : null,
      accessToken: data.session?.access_token || null,
      otpRequired: !data.session,
      delivery: {
        delivered: true,
        channel: 'supabase_auth_mailer',
        recipient: email
      },
      expiresInSeconds: config.otp.expirySeconds,
      resendCooldownSeconds: config.otp.resendCooldownSeconds
    };
  }

  async sendLoginOtpCloud({ email }) {
    const { error } = await this.supabaseAnon.auth.signInWithOtp({
      email,
      options: { shouldCreateUser: false }
    });
    if (error) {
      throw new AppError(400, error.message, 'LOGIN_OTP_FAILED');
    }
    return {
      otpRequired: true,
      email,
      delivery: {
        delivered: true,
        channel: 'supabase_auth_mailer',
        recipient: email
      },
      expiresInSeconds: config.otp.expirySeconds,
      resendCooldownSeconds: config.otp.resendCooldownSeconds
    };
  }

  async verifyCloudOtp({ email, token, purpose = 'signup' }) {
    let result = await this.supabaseAnon.auth.verifyOtp({
      email,
      token,
      type: 'email'
    });
    if ((result.error || !result.data?.session) && purpose !== 'login') {
      result = await this.supabaseAnon.auth.verifyOtp({
        email,
        token,
        type: 'signup'
      });
    }
    const { data, error } = result;
    if (error || !data?.session || !data?.user) {
      throw new AppError(400, error?.message || 'Invalid or expired 6-digit OTP code.', 'INVALID_OTP');
    }

    const { data: existingProfile } = await this.supabaseAdmin
      .from('profiles')
      .select('id, email, full_name, role')
      .eq('id', data.user.id)
      .maybeSingle();

    const metaRole = ['guest', 'staff', 'admin'].includes(data.user.user_metadata?.role)
      ? data.user.user_metadata.role
      : 'guest';
    const assignedRole = existingProfile?.role || metaRole;
    const fullName = existingProfile?.full_name || data.user.user_metadata?.full_name || email.split('@')[0];

    await this.supabaseAdmin
      .from('profiles')
      .upsert({
        id: data.user.id,
        email: data.user.email,
        full_name: fullName,
        role: assignedRole
      });

    return {
      user: {
        id: data.user.id,
        email: data.user.email,
        fullName,
        role: assignedRole,
        verified: true
      },
      accessToken: data.session.access_token
    };
  }

  async resendCloudOtp({ email, purpose = 'signup' }) {
    if (purpose === 'login') {
      return this.sendLoginOtpCloud({ email });
    }
    const { error } = await this.supabaseAnon.auth.resend({
      type: 'signup',
      email
    });
    if (error) {
      throw new AppError(400, error.message, 'OTP_RESEND_FAILED');
    }
    return {
      delivery: {
        delivered: true,
        channel: 'supabase_auth_mailer',
        recipient: email
      },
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
        msg = `Price dropped to $${updatedRoom.pricePerNight}/night!`;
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
