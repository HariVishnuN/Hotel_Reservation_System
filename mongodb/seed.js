import 'dotenv/config';
import { MongoClient } from 'mongodb';
import { createClient } from '@supabase/supabase-js';
import { SEED_HOTELS, SEED_ROOMS } from '../backend/data/seedData.js';

async function seedCloudDatabases() {
  const uri = process.env.MONGODB_URI;
  const dbName = process.env.MONGODB_DB_NAME || 'smart_hotel_cloud';

  if (!uri) {
    console.error('Missing MONGODB_URI in environment variables.');
    process.exit(1);
  }

  if (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) {
    const supabaseAdmin = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
    const hotelRows = SEED_HOTELS.map((h) => ({
      hotel_id: h.hotelId,
      name: h.name,
      stay_category: h.stayCategory,
      city: h.city,
      zone: h.zone,
      area: h.area,
      landmark: h.landmark,
      nearby_landmarks: h.landmark,
      country: h.country,
      address: h.address,
      star_rating: h.starRating,
      occupancy_pricing_enabled: h.occupancyPricingEnabled,
      tax_rate: h.taxRate
    }));
    const { error } = await supabaseAdmin.from('hotels').upsert(hotelRows, { onConflict: 'hotel_id' });
    if (error) {
      console.error('Supabase hotel upsert warning:', error.message);
    } else {
      console.log(`Supabase synced ${hotelRows.length} properties across hotels, inns, and heritage stays.`);
    }
  }

  const client = new MongoClient(uri);
  try {
    await client.connect();
    const db = client.db(dbName);
    const rooms = db.collection('rooms');

    await rooms.createIndex({ hotelId: 1, roomId: 1 }, { unique: true });
    await rooms.createIndex({ zone: 1, city: 1, stayCategory: 1 });
    await rooms.createIndex({ hotelId: 1, roomStatus: 1, roomType: 1, pricesPerNight: 1 });
    await rooms.createIndex({ facilities: 1 });

    let upserted = 0;
    let updated = 0;
    for (const room of SEED_ROOMS) {
      const now = new Date().toISOString();
      const result = await rooms.updateOne(
        { hotelId: room.hotelId, roomId: room.roomId },
        {
          $setOnInsert: { createdAt: now },
          $set: {
            hotelId: room.hotelId,
            hotelName: room.hotelName,
            stayCategory: room.stayCategory,
            zone: room.zone,
            city: room.city,
            area: room.area,
            landmark: room.landmark,
            roomId: room.roomId,
            roomType: room.roomType,
            roomCapacity: room.roomCapacity,
            pricesPerNight: room.pricesPerNight,
            pricePerNight: room.pricePerNight,
            effectivePricePerNight: room.effectivePricePerNight,
            roomStatus: room.roomStatus,
            housekeepingStatus: room.housekeepingStatus,
            facilities: room.facilities,
            floor: room.floor,
            title: room.title,
            description: room.description,
            bookedRanges: room.bookedRanges,
            version: room.version || 1,
            updatedAt: now
          }
        },
        { upsert: true }
      );
      if (result.upsertedCount > 0) upserted += 1;
      else if (result.modifiedCount > 0) updated += 1;
    }

    console.log(`MongoDB synced successfully (${upserted} inserted, ${updated} updated, ${SEED_ROOMS.length} total rooms).`);
  } finally {
    await client.close();
  }
}

seedCloudDatabases().catch((err) => {
  console.error('Database seed failed:', err.message);
  process.exit(1);
});
