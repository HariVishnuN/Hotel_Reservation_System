import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BedDouble,
  Bell,
  Building2,
  Calendar,
  Filter,
  GitCompare,
  Heart,
  MapPin,
  RotateCcw,
  Search,
  Sparkles,
  Star,
  X
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { useRouter } from '../router/RouterContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { apiRequest } from '../services/apiClient.js';
import { getHotelImage } from '../data/media.js';
import { Breadcrumbs } from '../components/Breadcrumbs.jsx';
import { SmartImage } from '../components/SmartImage.jsx';
import { RoomCard } from '../components/RoomCard.jsx';
import { RoomCardSkeletonGrid } from '../components/Skeletons.jsx';
import { AnimatedNumber } from '../components/AnimatedNumber.jsx';
import { ConciergeBar } from '../components/ConciergeBar.jsx';
import { TiltSpotlightCard } from '../components/TiltSpotlightCard.jsx';
import { RoomBookingWizardDrawer } from '../components/RoomBookingWizardDrawer.jsx';
import { CompareRoomsModal } from '../components/CompareRoomsModal.jsx';

const ZONES = ['ALL', 'South Zone', 'Central & East', 'North Goa', 'Western Coast', 'Heritage & Hills'];
const STAY_CATEGORIES = ['ALL', 'Hotel', 'Inn', 'Heritage Hotel', 'Resort', 'Boutique'];
const FACILITY_OPTIONS = [
  'Wi-Fi',
  'Ocean View',
  'Workspace',
  'Breakfast Included',
  'Balcony',
  'Mini Bar',
  'Spa Access',
  'Airport Shuttle',
  'AC'
];
const VIBE_PRESETS = [
  { id: 'coastal', label: 'Coastal & Beach', patch: { search: 'coastal', stayCategory: 'ALL' } },
  { id: 'work', label: 'IT Corridor & Wi-Fi', patch: { facilities: ['Wi-Fi', 'Workspace'], search: '' } },
  { id: 'heritage', label: 'Heritage & Palace', patch: { stayCategory: 'Heritage Hotel', search: '' } },
  { id: 'family', label: 'Family 4+ Guests', patch: { minCapacity: '4', search: '' } },
  { id: 'value', label: 'Under ₹200 / nt', patch: { maxPrice: '200', search: '' } }
];

export function DashboardPage({
  hotels,
  rooms,
  reservations,
  savedStays,
  filters,
  prefillBooking,
  onClearPrefillBooking,
  onUpdateFilters,
  onResetFilters,
  onSelectRecommendation,
  onBookingChanged,
  loading
}) {
  const { user, loyalty } = useAuth();
  const { searchParams, navigate } = useRouter();
  const { addToast } = useToast();

  const [selectedRoom, setSelectedRoom] = useState(null);
  const [compareIds, setCompareIds] = useState([]);
  const [compareOpen, setCompareOpen] = useState(false);
  const [showFacilities, setShowFacilities] = useState(false);

  const urlHotelId = searchParams.get('hotelId');
  useEffect(() => {
    if (urlHotelId && urlHotelId !== filters.hotelId) {
      onUpdateFilters({ hotelId: urlHotelId });
    }
  }, [urlHotelId, filters.hotelId, onUpdateFilters]);

  useEffect(() => {
    if (!prefillBooking || loading || rooms.length === 0) return;
    const match = rooms.find(
      (r) => r.hotelId === prefillBooking.hotelId && r.roomId === prefillBooking.roomId
    );
    if (match) {
      setSelectedRoom(match);
      onClearPrefillBooking?.();
    }
  }, [prefillBooking, rooms, loading, onClearPrefillBooking]);

  const savedSet = useMemo(
    () => new Set((savedStays || []).map((s) => `${s.hotelId}:${s.roomId}`)),
    [savedStays]
  );

  const savedAlerts = useMemo(
    () => (savedStays || []).filter((s) => Boolean(s.lastAlertMessage)),
    [savedStays]
  );

  const hasValidDates = Boolean(filters.checkIn && filters.checkOut && filters.checkOut > filters.checkIn);
  const nightsCount = hasValidDates
    ? Math.round((Date.parse(`${filters.checkOut}T00:00:00Z`) - Date.parse(`${filters.checkIn}T00:00:00Z`)) / 86400000)
    : 1;

  const metrics = useMemo(() => {
    const totalRooms = hotels.reduce((sum, h) => sum + (h.occupancy?.totalRooms || 0), 0);
    const availableRooms = hotels.reduce((sum, h) => sum + (h.occupancy?.availableCount || 0), 0);
    const activeBookings = reservations.filter(
      (r) => r.bookingStatus === 'Confirmed' || r.bookingStatus === 'CheckedIn'
    ).length;
    return { totalRooms, availableRooms, activeBookings };
  }, [hotels, reservations]);

  const minPriceByHotel = useMemo(() => {
    const map = new Map();
    for (const room of rooms) {
      const current = map.get(room.hotelId);
      if (current === undefined || room.effectivePricePerNight < current) {
        map.set(room.hotelId, room.effectivePricePerNight);
      }
    }
    return map;
  }, [rooms]);

  const visibleHotels = useMemo(() => {
    if (filters.zone && filters.zone !== 'ALL') {
      return hotels.filter((h) => h.zone === filters.zone);
    }
    return hotels;
  }, [hotels, filters.zone]);

  const sortedRooms = useMemo(() => {
    const list = [...rooms];
    if (filters.sortBy === 'price_asc') {
      list.sort((a, b) => a.effectivePricePerNight - b.effectivePricePerNight);
    } else if (filters.sortBy === 'price_desc') {
      list.sort((a, b) => b.effectivePricePerNight - a.effectivePricePerNight);
    } else {
      list.sort((a, b) => {
        if (a.isAvailableForDates !== b.isAvailableForDates) return a.isAvailableForDates ? -1 : 1;
        return a.effectivePricePerNight - b.effectivePricePerNight;
      });
    }
    return list;
  }, [rooms, filters.sortBy]);

  const comparedRooms = useMemo(
    () => sortedRooms.filter((r) => compareIds.includes(`${r.hotelId}:${r.roomId}`)),
    [sortedRooms, compareIds]
  );

  const handleToggleSave = async (room) => {
    const key = `${room.hotelId}:${room.roomId}`;
    const baseRate = room.pricesPerNight ?? room.pricePerNight;
    try {
      if (savedSet.has(key)) {
        await apiRequest(`/api/saved-stays/${room.hotelId}/${room.roomId}`, { method: 'DELETE' });
        addToast(`Removed ${room.roomId} from Watched Shortlist.`, { type: 'info' });
      } else {
        await apiRequest('/api/saved-stays', {
          method: 'POST',
          body: {
            hotelId: room.hotelId,
            roomId: room.roomId,
            targetMaxPrice: Math.max(50, Math.round(baseRate * 0.95)),
            alertOnPriceDrop: true,
            alertOnAvailable: true
          }
        });
        addToast(`Watching ${room.title}. Price-drop & availability alerts enabled.`, { title: 'Shortlist Active' });
      }
      onBookingChanged();
    } catch (err) {
      addToast(err.message, { type: 'error' });
    }
  };

  const handleToggleCompare = (room) => {
    const key = `${room.hotelId}:${room.roomId}`;
    setCompareIds((prev) => {
      if (prev.includes(key)) return prev.filter((item) => item !== key);
      if (prev.length >= 3) {
        addToast('Compare up to 3 rooms side-by-side at once.', { type: 'info' });
        return prev;
      }
      return [...prev, key];
    });
  };

  const handleJoinWaitlist = async (room) => {
    if (!hasValidDates) {
      addToast('Select valid check-in and check-out dates first.', { type: 'warning' });
      return;
    }
    try {
      const res = await apiRequest('/api/waitlist', {
        method: 'POST',
        body: {
          hotelId: room.hotelId,
          roomId: room.roomId,
          roomType: room.roomType,
          checkInDate: filters.checkIn,
          checkOutDate: filters.checkOut
        }
      });
      addToast(`Waitlist alert ${res.entry.waitlistId} registered for ${room.roomId}.`, {
        type: 'info',
        title: 'Waitlist Joined'
      });
      onBookingChanged();
    } catch (err) {
      addToast(err.message, { type: 'error', title: 'Waitlist Error' });
    }
  };

  const handleSelectProperty = (hotelId) => {
    onUpdateFilters({ hotelId });
    apiRequest(`/api/hotels/${hotelId}/view`, { method: 'POST' }).catch(() => {});
    document.getElementById('explorer-rooms-grid')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const toggleFacility = (facility) => {
    const exists = filters.facilities.includes(facility);
    onUpdateFilters({
      facilities: exists
        ? filters.facilities.filter((f) => f !== facility)
        : [...filters.facilities, facility]
    });
  };

  return (
    <div className="page-transition" style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <Breadcrumbs items={[{ label: 'Explore & AI Concierge' }]} />

      <section className="hero-banner">
        <div className="hero-content">
          <div className="hero-kicker">
            <Sparkles size={14} />
            <span>AetherStay Cloud • Traveler Discovery</span>
          </div>
          <h1 className="hero-title">
            Welcome, {user?.fullName?.split(' ')[0] || 'Traveler'}
          </h1>
          <p className="hero-subtitle">
            Discover curated hotels, inns, and heritage retreats across India with live dynamic INR pricing, atomic booking protection, and digital Express Check-In passes.
          </p>

          <div className="quick-book-bar" style={{ marginTop: '16px' }}>
            <div className="field">
              <label htmlFor="dash-checkin">Check-in</label>
              <input
                id="dash-checkin"
                className="input"
                type="date"
                value={filters.checkIn}
                onChange={(e) => onUpdateFilters({ checkIn: e.target.value })}
              />
            </div>

            <div className="field">
              <label htmlFor="dash-checkout">Check-out</label>
              <input
                id="dash-checkout"
                className="input"
                type="date"
                min={filters.checkIn || undefined}
                value={filters.checkOut}
                onChange={(e) => onUpdateFilters({ checkOut: e.target.value })}
              />
            </div>

            <div className="field">
              <label htmlFor="dash-guests">Guests</label>
              <select
                id="dash-guests"
                className="select"
                value={filters.minCapacity}
                onChange={(e) => onUpdateFilters({ minCapacity: e.target.value })}
              >
                <option value="">Any</option>
                <option value="1">1+ Guest</option>
                <option value="2">2+ Guests</option>
                <option value="3">3+ Guests</option>
                <option value="4">4+ Guests</option>
                <option value="6">6+ Guests</option>
              </select>
            </div>

            <div style={{ display: 'flex', alignItems: 'flex-end', gap: '8px' }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => document.getElementById('explorer-rooms-grid')?.scrollIntoView({ behavior: 'smooth' })}
              >
                <span>Browse Rooms</span>
                <ArrowRight size={15} />
              </button>
            </div>
          </div>

          <div className="hero-actions" style={{ marginTop: '14px' }}>
            <span className="facility-pill" style={{ background: 'rgba(255,255,255,0.9)' }}>
              <strong>{hotels.length}</strong> Published Properties • <strong>{metrics.availableRooms}</strong>/{metrics.totalRooms} Open Rooms
            </span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => navigate('/my-stays')}>
              <span>My Stays ({metrics.activeBookings} Active)</span>
            </button>
            {loyalty && (
              <span className="facility-pill" style={{ background: 'var(--aura-mint)', color: '#0f766e', fontWeight: 700 }}>
                {loyalty.tier} • <AnimatedNumber value={loyalty.points} /> pts
              </span>
            )}
          </div>
        </div>
      </section>

      <ConciergeBar
        checkIn={filters.checkIn}
        checkOut={filters.checkOut}
        guests={Number(filters.minCapacity || 2)}
        onSelectRecommendation={onSelectRecommendation}
      />

      {savedAlerts.length > 0 && (
        <div
          className="card spotlight-card"
          style={{
            padding: '12px 16px',
            background: 'var(--bg-emerald-soft)',
            borderColor: '#a7f3d0',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '10px',
            flexWrap: 'wrap'
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', color: '#047857', fontWeight: 600, fontSize: '0.86rem' }}>
            <Bell size={15} />
            <span>{savedAlerts.length} watched stay alert(s): {savedAlerts[0].lastAlertMessage}</span>
          </span>
          <button type="button" className="btn btn-sky btn-sm" onClick={() => navigate('/my-stays')}>
            View Watched Stays
          </button>
        </div>
      )}

      <div className="card filter-panel">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <Sparkles size={15} color="#0f766e" />
            <strong style={{ fontSize: '0.92rem' }}>Quick Vibes</strong>
            <div className="chip-group">
              {VIBE_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className="filter-chip"
                  onClick={() => onUpdateFilters(preset.patch)}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setShowFacilities((prev) => !prev)}
            >
              <Filter size={14} />
              <span>{showFacilities ? 'Hide Amenities' : 'Amenities Filter'}</span>
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={onResetFilters}>
              <RotateCcw size={14} />
              <span>Reset All</span>
            </button>
          </div>
        </div>

        <div className="filter-grid">
          <div className="field">
            <label htmlFor="flt-search">Search City, Hotel or Amenity</label>
            <div className="input-with-icon">
              <input
                id="flt-search"
                className="input"
                type="text"
                placeholder="Chennai, Goa, Ocean View..."
                value={filters.search}
                onChange={(e) => onUpdateFilters({ search: e.target.value })}
              />
              <Search size={15} style={{ position: 'absolute', right: '12px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
            </div>
          </div>

          <div className="field">
            <label htmlFor="flt-hotel">Property</label>
            <select
              id="flt-hotel"
              className="select"
              value={filters.hotelId}
              onChange={(e) => onUpdateFilters({ hotelId: e.target.value })}
            >
              <option value="ALL">All Published Properties ({hotels.length})</option>
              {hotels.map((h) => (
                <option key={h.hotelId} value={h.hotelId}>
                  {h.name} ({h.city})
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="flt-zone">Zone</label>
            <select
              id="flt-zone"
              className="select"
              value={filters.zone}
              onChange={(e) => onUpdateFilters({ zone: e.target.value })}
            >
              {ZONES.map((z) => (
                <option key={z} value={z}>{z === 'ALL' ? 'All Zones' : z}</option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="flt-category">Category</label>
            <select
              id="flt-category"
              className="select"
              value={filters.stayCategory}
              onChange={(e) => onUpdateFilters({ stayCategory: e.target.value })}
            >
              {STAY_CATEGORIES.map((c) => (
                <option key={c} value={c}>{c === 'ALL' ? 'All Categories' : c}</option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="flt-min-price">Min ₹ / night</label>
            <input
              id="flt-min-price"
              className="input mono"
              type="number"
              min="0"
              max="500000"
              placeholder="e.g. 80"
              value={filters.minPrice}
              onChange={(e) => onUpdateFilters({ minPrice: e.target.value })}
            />
          </div>

          <div className="field">
            <label htmlFor="flt-max-price">Max ₹ / night</label>
            <input
              id="flt-max-price"
              className="input mono"
              type="number"
              min="0"
              max="500000"
              placeholder="e.g. 4500"
              value={filters.maxPrice}
              onChange={(e) => onUpdateFilters({ maxPrice: e.target.value })}
            />
          </div>

          <div className="field">
            <label htmlFor="flt-sort">Sort Results</label>
            <select
              id="flt-sort"
              className="select"
              value={filters.sortBy}
              onChange={(e) => onUpdateFilters({ sortBy: e.target.value })}
            >
              <option value="recommended">Recommended</option>
              <option value="price_asc">Price: Low to High</option>
              <option value="price_desc">Price: High to Low</option>
            </select>
          </div>
        </div>

        {showFacilities && (
          <div className="facilities-strip" style={{ marginTop: '12px' }}>
            <div className="chip-group">
              {FACILITY_OPTIONS.map((fac) => (
                <button
                  key={fac}
                  type="button"
                  className={`filter-chip ${filters.facilities.includes(fac) ? 'selected' : ''}`}
                  onClick={() => toggleFacility(fac)}
                >
                  {fac}
                </button>
              ))}
            </div>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.82rem', fontWeight: 500, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={filters.availableOnly}
                onChange={(e) => onUpdateFilters({ availableOnly: e.target.checked })}
              />
              <span>Instant available dates only</span>
            </label>
          </div>
        )}
      </div>

      <section id="explorer-rooms-grid" style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
          <h2 style={{ fontSize: '1.22rem', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <BedDouble size={18} color="#0f766e" />
            <span>Available Suites & Rooms ({sortedRooms.length})</span>
          </h2>
          {!hasValidDates && (
            <span style={{ fontSize: '0.82rem', color: '#b45309', display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
              <Calendar size={14} />
              <span>Select valid check-in & check-out dates for full GST stay pricing.</span>
            </span>
          )}
        </div>

        {loading ? (
          <RoomCardSkeletonGrid count={6} />
        ) : sortedRooms.length === 0 ? (
          <div className="card empty-state" style={{ padding: '44px 20px' }}>
            <Search size={34} color="#94a3b8" />
            <h3>No rooms match your current filters</h3>
            <p style={{ maxWidth: '460px', fontSize: '0.86rem' }}>
              Try adjusting your price ceiling, switching zones, or clearing amenity requirements.
            </p>
            <button type="button" className="btn btn-primary btn-sm" onClick={onResetFilters}>
              <RotateCcw size={14} />
              <span>Reset All Filters</span>
            </button>
          </div>
        ) : (
          <div className="rooms-grid">
            {sortedRooms.map((room, idx) => {
              const key = `${room.hotelId}:${room.roomId}`;
              return (
                <RoomCard
                  key={key}
                  room={room}
                  index={idx}
                  hasDateRange={hasValidDates}
                  isSaved={savedSet.has(key)}
                  isCompared={compareIds.includes(key)}
                  onToggleSave={handleToggleSave}
                  onToggleCompare={handleToggleCompare}
                  onReserve={(r) => setSelectedRoom(r)}
                  onJoinWaitlist={handleJoinWaitlist}
                />
              );
            })}
          </div>
        )}
      </section>

      <section style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
          <h2 style={{ fontSize: '1.22rem', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Building2 size={18} color="#0284c7" />
            <span>Featured Hotels, Inns & Heritage Hubs ({visibleHotels.length})</span>
          </h2>
          {filters.hotelId !== 'ALL' && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => onUpdateFilters({ hotelId: 'ALL' })}>
              Show All Properties
            </button>
          )}
        </div>

        <div className="property-hub-grid">
          {visibleHotels.map((hotel, idx) => {
            const occ = hotel.occupancy?.occupancyPercent ?? 0;
            const startingPrice = minPriceByHotel.get(hotel.hotelId);
            return (
              <TiltSpotlightCard
                key={hotel.hotelId}
                as="article"
                className="card glass-panel property-hub-card stagger-reveal"
                style={{ '--stagger-index': idx }}
              >
                <div className="property-hub-media aspect-16-10">
                  <SmartImage
                    src={hotel.heroImageUrl || getHotelImage(hotel.hotelId)}
                    alt={`${hotel.name} exterior`}
                    fallbackTitle={hotel.name}
                    className="ken-burns-img"
                  />
                  <div className="media-overlay-badge">
                    <span className="room-id-tag">{hotel.stayCategory || 'Hotel'}</span>
                    <span className="status-badge status-available">
                      <Star size={12} />
                      <span>{hotel.starRating}</span>
                    </span>
                  </div>
                </div>

                <div style={{ padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: '10px', flex: 1 }}>
                  <div>
                    <div style={{ fontSize: '0.73rem', fontWeight: 700, color: 'var(--accent-teal-hover)' }}>
                      {hotel.zone} • {hotel.city}
                    </div>
                    <h3 style={{ fontSize: '1.05rem', fontWeight: 700 }}>{hotel.name}</h3>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '0.79rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                      <MapPin size={12} color="#0d9488" />
                      <span>{hotel.address}</span>
                    </div>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 'auto', paddingTop: '10px', borderTop: '1px dashed var(--border-light)' }}>
                    <div className="tabular-nums">
                      <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)', display: 'block' }}>Starting Tonight · {occ}% Occ</span>
                      <strong className="mono" style={{ fontSize: '1.08rem' }}>
                        {startingPrice ? `₹${startingPrice}` : 'View Rooms'}
                      </strong>
                    </div>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => handleSelectProperty(hotel.hotelId)}
                    >
                      <span>View Property</span>
                      <ArrowRight size={14} />
                    </button>
                  </div>
                </div>
              </TiltSpotlightCard>
            );
          })}
        </div>
      </section>

      {(comparedRooms.length > 0 || savedStays.length > 0) && (
        <div className="compare-tray">
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            {comparedRooms.length > 0 ? (
              <>
                <GitCompare size={17} color="#0d9488" />
                <strong>{comparedRooms.length} room(s) selected for comparison</strong>
              </>
            ) : (
              <>
                <Heart size={16} color="#e11d48" />
                <strong>{savedStays.length} watched stay alert(s) active</strong>
              </>
            )}
          </div>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            {comparedRooms.length > 0 && (
              <>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setCompareIds([])}>
                  <X size={14} />
                  <span>Clear Compare</span>
                </button>
                <button type="button" className="btn btn-primary btn-sm" onClick={() => setCompareOpen(true)}>
                  Compare Side-by-Side
                </button>
              </>
            )}
            <button type="button" className="btn btn-sky btn-sm" onClick={() => navigate('/my-stays')}>
              My Shortlist & Stays
            </button>
          </div>
        </div>
      )}

      {compareOpen && (
        <CompareRoomsModal
          rooms={comparedRooms}
          nights={nightsCount}
          onClose={() => setCompareOpen(false)}
          onSelectRoom={(room) => setSelectedRoom(room)}
        />
      )}

      <RoomBookingWizardDrawer
        room={selectedRoom}
        initialCheckIn={filters.checkIn}
        initialCheckOut={filters.checkOut}
        initialGuests={prefillBooking?.guestsCount || Number(filters.minCapacity || 2)}
        initialRequests={prefillBooking?.specialRequests}
        isSaved={selectedRoom ? savedSet.has(`${selectedRoom.hotelId}:${selectedRoom.roomId}`) : false}
        onToggleSave={handleToggleSave}
        onClose={() => setSelectedRoom(null)}
        onSuccess={onBookingChanged}
        onNavigateBookings={() => navigate('/my-stays')}
      />
    </div>
  );
}
