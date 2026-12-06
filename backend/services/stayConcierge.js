import { config } from '../config/env.js';
import { calculateNights, datesOverlap } from '../utils/dates.js';
import { buildStayPriceBreakdown, computeDemandPulse, computeDynamicPricing } from '../utils/pricing.js';
import { calculateHotelOccupancy } from './hotelAnalyticsService.js';

const LOCATION_SYNONYMS = [
  { key: 'chennai', label: 'Chennai', terms: ['chennai', 'madras'] },
  { key: 'omr', label: 'OMR Thoraipakkam', terms: ['omr', 'thoraipakkam', 'tidel', 'it corridor', 'perungudi'] },
  { key: 'ecr', label: 'ECR Neelankarai', terms: ['ecr', 'east coast road', 'neelankarai'] },
  { key: 'bengaluru', label: 'Bengaluru', terms: ['bengaluru', 'bangalore', 'blr'] },
  { key: 'whitefield', label: 'Whitefield', terms: ['whitefield', 'itpl', 'brookefield'] },
  { key: 'indiranagar', label: 'Indiranagar', terms: ['indiranagar', '100 feet', 'hal'] },
  { key: 'goa', label: 'North Goa', terms: ['goa', 'candolim', 'assagao', 'anjuna', 'aguada', 'north goa'] },
  { key: 'mumbai', label: 'Mumbai', terms: ['mumbai', 'marine drive', 'churchgate', 'western coast', 'bombay'] },
  { key: 'mysuru', label: 'Mysuru', terms: ['mysuru', 'mysore', 'palace', 'lalitha'] },
  { key: 'ooty', label: 'Ooty', terms: ['ooty', 'nilgiri', 'tea estate', 'hill', 'hills', 'botanical'] }
];

const CATEGORY_PATTERNS = [
  { category: 'Heritage Hotel', terms: ['heritage', 'boutique', 'palace', 'portuguese', 'historic', 'vintage'] },
  { category: 'Inn', terms: ['business', 'inn', 'tech', 'commuter', 'intern', 'corporate'] },
  { category: 'Hotel', terms: ['resort', 'hotel', 'sanctuary', 'flagship'] }
];

const VIBE_DEFINITIONS = [
  {
    key: 'quiet',
    label: 'Quiet Retreat',
    terms: ['quiet', 'peaceful', 'calm', 'serene', 'tea', 'retreat', 'relax', 'hill'],
    roomSignals: ['quiet', 'serene', 'heritage', 'tea', 'hill', 'courtyard', 'botanical', 'garden']
  },
  {
    key: 'coastal',
    label: 'Coastal & Beach',
    terms: ['coastal', 'beach', 'beachfront', 'sea', 'ocean', 'shore', 'breeze', 'promenade', 'sunset'],
    roomSignals: ['ocean view', 'beach', 'sea', 'coast', 'ecr', 'candolim', 'marine drive', 'shore', 'breeze']
  },
  {
    key: 'work',
    label: 'Remote Work & Wi-Fi',
    terms: ['work', 'wifi', 'wi-fi', 'fiber', 'workspace', 'desk', 'office', 'business', 'meeting', 'tech'],
    roomSignals: ['workspace', 'wi-fi', 'monitor', 'ergonomic', 'study', 'itpl', 'omr', 'tech']
  },
  {
    key: 'family',
    label: 'Family Spacious',
    terms: ['family', 'kids', 'group', 'villa', 'spacious', 'parents'],
    roomSignals: ['family villa', 'villa', 'two-bedroom', 'spacious', 'lawn']
  },
  {
    key: 'luxury',
    label: 'Luxury & Spa',
    terms: ['luxury', 'premium', 'suite', 'presidential', 'spa', 'plunge', 'upscale', 'honeymoon'],
    roomSignals: ['presidential suite', 'executive suite', 'spa access', 'plunge', 'club lounge', 'luxury']
  },
  {
    key: 'budget',
    label: 'Value Friendly',
    terms: ['budget', 'affordable', 'cheap', 'value', 'compact', 'saver', 'economical'],
    roomSignals: ['standard', 'compact', 'value', 'studio']
  }
];

function extractBudgetPreference(queryText) {
  const lower = String(queryText || '').toLowerCase();
  const match =
    lower.match(/(?:under|below|max|within|up to|less than|<=|<)\s*(₹|rs\.?|inr|\$|usd)?\s*(\d[\d,]*)/i) ||
    lower.match(/(\d[\d,]*)\s*(?:₹|rs\.?|inr|\$|usd)?\s*(?:budget|max|per night|\/night)/i);
  if (!match) {
    return null;
  }
  const hasExplicitInr = /(₹|rs\.?|inr|rupees)/i.test(lower);
  const rawToken = match.find((group, idx) => idx > 0 && group && /^\d[\d,]*$/.test(group));
  const amount = Number(String(rawToken || '0').replace(/,/g, ''));
  if (!Number.isFinite(amount) || amount <= 0) {
    return null;
  }
  const normalizedUsdCap = hasExplicitInr || amount >= 800 ? Math.max(70, Math.round(amount / 45)) : amount;
  return {
    rawAmount: amount,
    currency: hasExplicitInr || amount >= 800 ? 'INR' : 'USD',
    maxUsdPerNight: normalizedUsdCap,
    displayLabel: hasExplicitInr || amount >= 800 ? `Under ₹${amount.toLocaleString()}/night` : `Under $${amount}/night`
  };
}

export function parseStayQuery(queryText) {
  const lower = String(queryText || '').toLowerCase();

  const locations = LOCATION_SYNONYMS.filter((loc) => loc.terms.some((term) => lower.includes(term))).map((loc) => ({
    key: loc.key,
    label: loc.label
  }));

  const categories = CATEGORY_PATTERNS.filter((entry) => entry.terms.some((term) => lower.includes(term))).map(
    (entry) => entry.category
  );

  const vibes = VIBE_DEFINITIONS.filter((vibe) => vibe.terms.some((term) => lower.includes(term)));
  const budget = extractBudgetPreference(lower);

  return {
    locations,
    categories,
    vibes: vibes.map((v) => ({ key: v.key, label: v.label })),
    budget,
    vibeDefinitions: vibes
  };
}

function getSavingsOrSurgeLabel(pricing) {
  if (pricing.factor < 1) {
    const pct = Math.round((1 - pricing.factor) * 100);
    return `Save ${pct}% (${pricing.label})`;
  }
  if (pricing.factor > 1) {
    const pct = Math.round((pricing.factor - 1) * 100);
    return `+${pct}% ${pricing.label.replace(/\s*\(.*\)/, '')}`;
  }
  return pricing.label;
}

export async function recommendStays({ store, query, checkIn, checkOut, guests }) {
  const parsed = parseStayQuery(query);
  const nights = checkIn && checkOut ? calculateNights(checkIn, checkOut) : 1;

  const [hotels, allRooms, activeReservations] = await Promise.all([
    store.listHotels(),
    store.listRooms({}),
    store.listReservations({})
  ]);

  const hotelMap = new Map(hotels.map((h) => [h.hotelId, h]));
  const occupancyCache = new Map();

  const publicRooms = allRooms.filter((r) => {
    const parentHotel = hotelMap.get(r.hotelId);
    if ((parentHotel?.publishedStatus || 'published') === 'draft') return false;
    if (r.roomStatus === 'Maintenance') return false;
    return true;
  });
  const candidateRooms = guests ? publicRooms.filter((r) => r.roomCapacity >= guests) : publicRooms;

  const scored = candidateRooms.map((room) => {
    const hotel = hotelMap.get(room.hotelId) || {
      hotelId: room.hotelId,
      name: room.hotelName || room.hotelId,
      stayCategory: room.stayCategory || 'Hotel',
      city: room.city || '',
      zone: room.zone || '',
      area: room.area || '',
      landmark: room.landmark || '',
      starRating: 4.5,
      taxRate: 0.12,
      occupancyPricingEnabled: true
    };

    if (!occupancyCache.has(room.hotelId)) {
      occupancyCache.set(
        room.hotelId,
        calculateHotelOccupancy({
          rooms: allRooms,
          reservations: activeReservations,
          hotelId: room.hotelId,
          checkIn,
          checkOut
        })
      );
    }

    const hotelOcc = occupancyCache.get(room.hotelId);
    const baseRate = room.pricesPerNight ?? room.pricePerNight;
    const pricing = computeDynamicPricing({
      basePricePerNight: baseRate,
      occupancyRate: hotelOcc.occupancyRate,
      enabled: config.enableDynamicPricing && hotel.occupancyPricingEnabled,
      yieldAutopilot: hotel.yieldAutopilot
    });
    const demandPulse = computeDemandPulse({
      occupancyRate: hotelOcc.occupancyRate,
      pricingTier: pricing.tier
    });

    const bookedRanges = room.bookedRanges || [];
    const overlapping = checkIn && checkOut
      ? activeReservations.find(
          (res) =>
            res.hotelId === room.hotelId &&
            res.roomId === room.roomId &&
            (res.bookingStatus === 'Confirmed' || res.bookingStatus === 'CheckedIn') &&
            datesOverlap(checkIn, checkOut, res.checkInDate, res.checkOutDate)
        ) ||
        bookedRanges.find(
          (range) =>
            (range.bookingStatus === 'Confirmed' || range.bookingStatus === 'CheckedIn') &&
            datesOverlap(checkIn, checkOut, range.checkInDate, range.checkOutDate)
        )
      : null;

    let available = room.roomStatus !== 'Maintenance' && !overlapping;
    let availabilityReason = 'Ready for instant booking';
    if (room.roomStatus === 'Maintenance') {
      available = false;
      availabilityReason = 'Scheduled maintenance';
    } else if (overlapping) {
      available = false;
      availabilityReason = `Booked ${overlapping.checkInDate} to ${overlapping.checkOutDate}`;
    } else if (!checkIn && (room.roomStatus === 'Occupied' || room.roomStatus === 'Reserved')) {
      availabilityReason = `Currently ${room.roomStatus} (available upcoming dates)`;
    }

    const haystack = [
      room.hotelId,
      hotel.name,
      hotel.stayCategory,
      hotel.zone,
      hotel.city,
      hotel.area,
      hotel.landmark,
      room.roomType,
      room.title,
      room.description,
      ...(room.facilities || [])
    ]
      .join(' ')
      .toLowerCase();

    const reasons = [];

    let budgetScore = 24;
    if (parsed.budget) {
      const cap = parsed.budget.maxUsdPerNight;
      if (pricing.effectivePricePerNight <= cap) {
        budgetScore = 35;
        reasons.push(`Within budget (₹${pricing.effectivePricePerNight}/nt)`);
      } else {
        const overRatio = (pricing.effectivePricePerNight - cap) / Math.max(1, cap);
        budgetScore = Math.max(0, Math.round(35 * (1 - overRatio * 1.4)));
      }
    } else if (parsed.vibes.some((v) => v.key === 'budget')) {
      budgetScore = pricing.effectivePricePerNight <= 115 ? 35 : pricing.effectivePricePerNight <= 155 ? 24 : 12;
      if (pricing.effectivePricePerNight <= 125) reasons.push(`Great value at ₹${pricing.effectivePricePerNight}/nt`);
    } else if (parsed.vibes.some((v) => v.key === 'luxury')) {
      budgetScore = pricing.effectivePricePerNight >= 220 || (hotel.starRating || 4.5) >= 4.8 ? 35 : 22;
    } else {
      budgetScore = pricing.effectivePricePerNight <= 160 ? 31 : 25;
    }

    let locationVibeScore = 0;
    const hasIntentSignals = parsed.locations.length > 0 || parsed.categories.length > 0 || parsed.vibeDefinitions.length > 0;
    if (!hasIntentSignals) {
      locationVibeScore = hotel.starRating >= 4.7 ? 24 : 20;
    } else {
      let maxPoints = 0;
      let earnedPoints = 0;

      if (parsed.locations.length > 0) {
        maxPoints += 16;
        const matchedLoc = parsed.locations.find((loc) =>
          haystack.includes(loc.key) || haystack.includes(loc.label.toLowerCase())
        );
        if (matchedLoc) {
          earnedPoints += 16;
          reasons.push(`${hotel.city || hotel.area} zone match`);
        }
      }

      if (parsed.categories.length > 0) {
        maxPoints += 7;
        const stayCat = hotel.stayCategory || 'Hotel';
        if (parsed.categories.includes(stayCat)) {
          earnedPoints += 7;
          reasons.push(`${stayCat} stay fit`);
        }
      }

      if (parsed.vibeDefinitions.length > 0) {
        const vibeWeight = parsed.locations.length > 0 ? 7 : 23;
        maxPoints += vibeWeight;
        let vibeHits = 0;
        for (const vibe of parsed.vibeDefinitions) {
          const hit =
            vibe.roomSignals.some((sig) => haystack.includes(sig)) ||
            (vibe.key === 'family' && room.roomCapacity >= 4) ||
            (vibe.key === 'quiet' && pricing.tier === 'offpeak') ||
            (vibe.key === 'budget' && pricing.effectivePricePerNight <= 125);
          if (hit) {
            vibeHits += 1;
            if (reasons.length < 3) reasons.push(vibe.label);
          }
        }
        earnedPoints += Math.round((vibeHits / parsed.vibeDefinitions.length) * vibeWeight);
      }

      locationVibeScore = maxPoints > 0 ? Math.min(30, Math.round((earnedPoints / maxPoints) * 30)) : 20;
    }

    let dynamicValueScore = 15;
    if (pricing.factor < 1) {
      dynamicValueScore = 20;
      if (reasons.length < 3) reasons.push('Off-peak 10% savings');
    } else if (pricing.factor === 1) {
      dynamicValueScore = 15;
    } else if (pricing.factor <= 1.1) {
      dynamicValueScore = 10;
    } else {
      dynamicValueScore = 6;
    }

    const availabilityScore = available ? 15 : room.roomStatus === 'Maintenance' ? 0 : 4;
    if (available && reasons.length < 3) {
      reasons.push('Instant booking open');
    }

    const matchScore = Math.min(100, Math.max(10, budgetScore + locationVibeScore + dynamicValueScore + availabilityScore));
    if (reasons.length === 0) {
      reasons.push(`${hotel.starRating}★ ${hotel.stayCategory || 'Hotel'}`);
    }

    const stayBreakdown = buildStayPriceBreakdown({
      basePricePerNight: baseRate,
      effectivePricePerNight: pricing.effectivePricePerNight,
      dynamicPricingFactor: pricing.factor,
      dynamicPricingLabel: pricing.label,
      nights: Math.max(1, nights),
      taxRate: hotel.taxRate
    });

    return {
      ...room,
      ownerId: hotel.ownerId || room.ownerId,
      hotelName: hotel.name,
      stayCategory: hotel.stayCategory || 'Hotel',
      zone: hotel.zone,
      city: hotel.city,
      area: hotel.area,
      landmark: hotel.landmark || hotel.nearbyLandmarks || '',
      hotelCity: hotel.city,
      hotelZone: hotel.zone,
      pricesPerNight: baseRate,
      pricePerNight: baseRate,
      effectivePricePerNight: pricing.effectivePricePerNight,
      dynamicNightlyRate: pricing.effectivePricePerNight,
      baseNightlyRate: baseRate,
      dynamicPricingFactor: pricing.factor,
      dynamicPricingLabel: pricing.label,
      dynamicPricingTier: pricing.tier,
      demandPulse,
      savingsOrSurgeLabel: getSavingsOrSurgeLabel(pricing),
      available,
      isAvailableForDates: available,
      availabilityReason,
      stayBreakdown,
      matchScore,
      matchReasons: reasons.slice(0, 3)
    };
  });

  scored.sort((a, b) => {
    if (b.matchScore !== a.matchScore) return b.matchScore - a.matchScore;
    if (a.available !== b.available) return a.available ? -1 : 1;
    return a.dynamicNightlyRate - b.dynamicNightlyRate;
  });

  return {
    query,
    parsedIntent: {
      locations: parsed.locations.map((l) => l.label),
      categories: parsed.categories,
      vibes: parsed.vibes.map((v) => v.label),
      budget: parsed.budget ? parsed.budget.displayLabel : null
    },
    recommendations: scored.slice(0, 5)
  };
}
