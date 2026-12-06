import { useEffect, useMemo, useState } from 'react';
import { Calendar, Filter, GitCompare, RotateCcw, Search, SlidersHorizontal, X } from 'lucide-react';
import { useRouter } from '../router/RouterContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { apiRequest } from '../services/apiClient.js';
import { Breadcrumbs } from '../components/Breadcrumbs.jsx';
import { RoomCard } from '../components/RoomCard.jsx';
import { RoomCardSkeletonGrid } from '../components/Skeletons.jsx';
import { RoomBookingWizardDrawer } from '../components/RoomBookingWizardDrawer.jsx';
import { CompareRoomsModal } from '../components/CompareRoomsModal.jsx';

const ZONES = ['ALL', 'South Zone', 'Central & East', 'North Goa', 'Western Coast', 'Heritage & Hills'];
const STAY_CATEGORIES = ['ALL', 'Hotel', 'Inn', 'Heritage Hotel'];
const ROOM_TYPES = ['ALL', 'Standard', 'Deluxe', 'Executive Suite', 'Family Villa', 'Presidential Suite'];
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

export function RoomsPage({
  hotels,
  rooms,
  savedStays,
  loading,
  filters,
  prefillBooking,
  onClearPrefillBooking,
  onUpdateFilters,
  onResetFilters,
  onBookingChanged
}) {
  const { searchParams, navigate } = useRouter();
  const { addToast } = useToast();
  const [showAdvanced, setShowAdvanced] = useState(true);
  const [selectedRoom, setSelectedRoom] = useState(null);
  const [compareIds, setCompareIds] = useState([]);
  const [compareOpen, setCompareOpen] = useState(false);

  const cityAreaOptions = useMemo(() => {
    const unique = new Set();
    hotels.forEach((h) => {
      if (h.city) unique.add(h.city);
      if (h.area) unique.add(h.area);
    });
    return ['ALL', ...Array.from(unique)];
  }, [hotels]);

  useEffect(() => {
    const urlHotel = searchParams.get('hotelId');
    if (urlHotel && urlHotel !== filters.hotelId) {
      onUpdateFilters({ hotelId: urlHotel });
    }
  }, [searchParams]);

  useEffect(() => {
    if (!prefillBooking || rooms.length === 0) return;
    const match = rooms.find(
      (r) => r.hotelId === prefillBooking.hotelId && r.roomId === prefillBooking.roomId
    );
    if (match) {
      setSelectedRoom(match);
      onClearPrefillBooking();
    }
  }, [prefillBooking, rooms, onClearPrefillBooking]);

  const hasValidDates = Boolean(filters.checkIn && filters.checkOut && filters.checkOut > filters.checkIn);

  const nightsCount = hasValidDates
    ? Math.round((Date.parse(`${filters.checkOut}T00:00:00Z`) - Date.parse(`${filters.checkIn}T00:00:00Z`)) / 86400000)
    : 1;

  const savedSet = new Set((savedStays || []).map((s) => `${s.hotelId}:${s.roomId}`));

  const toggleFacility = (facility) => {
    const exists = filters.facilities.includes(facility);
    const next = exists
      ? filters.facilities.filter((f) => f !== facility)
      : [...filters.facilities, facility];
    onUpdateFilters({ facilities: next });
  };

  const handleToggleSave = async (room) => {
    const key = `${room.hotelId}:${room.roomId}`;
    const baseRate = room.pricesPerNight ?? room.pricePerNight;
    try {
      if (savedSet.has(key)) {
        await apiRequest(`/api/saved-stays/${room.hotelId}/${room.roomId}`, { method: 'DELETE' });
        addToast(`Removed ${room.roomId} from Saved Stays.`, { type: 'info' });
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
        addToast(`Saved ${room.title}. Price-drop & availability alerts enabled.`, { title: 'Saved to Shortlist' });
      }
      onBookingChanged();
    } catch (err) {
      addToast(err.message, { type: 'error' });
    }
  };

  const handleToggleCompare = (room) => {
    const key = `${room.hotelId}:${room.roomId}`;
    setCompareIds((prev) => {
      if (prev.includes(key)) {
        return prev.filter((item) => item !== key);
      }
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
        title: 'Waitlist Subscribed'
      });
      onBookingChanged();
    } catch (err) {
      addToast(err.message, { type: 'error', title: 'Waitlist Error' });
    }
  };

  const comparedRooms = rooms.filter((r) => compareIds.includes(`${r.hotelId}:${r.roomId}`));

  return (
    <div className="page-transition">
      <Breadcrumbs items={[{ label: 'Room Explorer & Trip Planner' }]} />

      <div className="card glass-panel filter-panel">
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: '14px',
            flexWrap: 'wrap',
            gap: '10px'
          }}
        >
          <div>
            <h1 style={{ fontSize: '1.36rem', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Search size={19} color="#0d9488" />
              <span>Zone-Wise Room Explorer & Booking Wizard</span>
            </h1>
            <p style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
              Filter across Hotels, Inns & Heritage Hotels with live bookedRanges overlap verification and dynamic pricing.
            </p>
          </div>

          <div style={{ display: 'flex', gap: '8px' }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setShowAdvanced((v) => !v)}
            >
              <SlidersHorizontal size={14} />
              <span>{showAdvanced ? 'Compact Filters' : 'Zones & Facilities'}</span>
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={onResetFilters}>
              <RotateCcw size={14} />
              <span>Reset</span>
            </button>
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px', marginBottom: '14px' }}>
          <div className="chip-group">
            {ZONES.map((z) => (
              <button
                key={z}
                type="button"
                className={`filter-chip ${filters.zone === z ? 'selected' : ''}`}
                onClick={() => onUpdateFilters({ zone: z, hotelId: 'ALL' })}
              >
                {z === 'ALL' ? 'All Zones' : z}
              </button>
            ))}
          </div>

          <div className="chip-group">
            {STAY_CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                className={`filter-chip ${filters.stayCategory === cat ? 'selected' : ''}`}
                onClick={() => onUpdateFilters({ stayCategory: cat, hotelId: 'ALL' })}
              >
                {cat === 'ALL' ? 'All Stay Types' : cat}
              </button>
            ))}
          </div>
        </div>

        <div className="filter-grid">
          <div className="field">
            <label htmlFor="flt-search">Keyword / Landmark</label>
            <input
              id="flt-search"
              className="input"
              type="text"
              placeholder="ECR, Indiranagar, Ooty..."
              value={filters.search}
              onChange={(e) => onUpdateFilters({ search: e.target.value })}
            />
          </div>

          <div className="field">
            <label htmlFor="flt-cityarea">City / Area</label>
            <select
              id="flt-cityarea"
              className="select"
              value={filters.cityArea}
              onChange={(e) => onUpdateFilters({ cityArea: e.target.value })}
            >
              {cityAreaOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt === 'ALL' ? 'All Cities & Areas' : opt}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="flt-hotel">Property (Hotel ID)</label>
            <select
              id="flt-hotel"
              className="select"
              value={filters.hotelId}
              onChange={(e) => onUpdateFilters({ hotelId: e.target.value })}
            >
              <option value="ALL">All Properties</option>
              {hotels.map((h) => (
                <option key={h.hotelId} value={h.hotelId}>
                  {h.hotelId} — {h.name}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="flt-checkin">Check-in Date</label>
            <input
              id="flt-checkin"
              className="input"
              type="date"
              value={filters.checkIn}
              onChange={(e) => onUpdateFilters({ checkIn: e.target.value })}
            />
          </div>

          <div className="field">
            <label htmlFor="flt-checkout">Check-out Date</label>
            <input
              id="flt-checkout"
              className="input"
              type="date"
              min={filters.checkIn || undefined}
              value={filters.checkOut}
              onChange={(e) => onUpdateFilters({ checkOut: e.target.value })}
            />
          </div>

          <div className="field">
            <label htmlFor="flt-type">Room Type</label>
            <select
              id="flt-type"
              className="select"
              value={filters.roomType}
              onChange={(e) => onUpdateFilters({ roomType: e.target.value })}
            >
              {ROOM_TYPES.map((type) => (
                <option key={type} value={type}>
                  {type === 'ALL' ? 'All Room Types' : type}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="flt-capacity">Min Capacity</label>
            <select
              id="flt-capacity"
              className="select"
              value={filters.minCapacity}
              onChange={(e) => onUpdateFilters({ minCapacity: e.target.value })}
            >
              <option value="">Any Guests</option>
              <option value="1">1+ Guest</option>
              <option value="2">2+ Guests</option>
              <option value="3">3+ Guests</option>
              <option value="4">4+ Guests</option>
              <option value="5">5+ Guests</option>
            </select>
          </div>

          <div className="field">
            <label htmlFor="flt-min-price">Min Price (₹)</label>
            <input
              id="flt-min-price"
              className="input"
              type="number"
              min="0"
              max="500000"
              step="10"
              placeholder="e.g. 70"
              value={filters.minPrice}
              onChange={(e) => onUpdateFilters({ minPrice: e.target.value })}
            />
          </div>

          <div className="field">
            <label htmlFor="flt-max-price">Max Price (₹)</label>
            <input
              id="flt-max-price"
              className="input"
              type="number"
              min="50"
              max="500000"
              step="10"
              placeholder="e.g. 400"
              value={filters.maxPrice}
              onChange={(e) => onUpdateFilters({ maxPrice: e.target.value })}
            />
          </div>
        </div>

        {showAdvanced && (
          <div className="facilities-strip">
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', flex: 1 }}>
              <div style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <Filter size={13} color="#0284c7" />
                <span>Filter by Facilities</span>
              </div>
              <div className="chip-group">
                {FACILITY_OPTIONS.map((fac) => {
                  const selected = filters.facilities.includes(fac);
                  return (
                    <button
                      key={fac}
                      type="button"
                      className={`filter-chip ${selected ? 'selected' : ''}`}
                      onClick={() => toggleFacility(fac)}
                    >
                      {fac}
                    </button>
                  );
                })}
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '7px', fontSize: '0.84rem', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={filters.availableOnly}
                  onChange={(e) => onUpdateFilters({ availableOnly: e.target.checked })}
                />
                <span>Available for dates only</span>
              </label>

              <select
                aria-label="Sort rooms"
                className="select"
                style={{ width: 'auto' }}
                value={filters.sortBy}
                onChange={(e) => onUpdateFilters({ sortBy: e.target.value })}
              >
                <option value="price_asc">Price: Low to High</option>
                <option value="price_desc">Price: High to Low</option>
                <option value="capacity_desc">Highest Capacity</option>
                <option value="room_id">Room ID</option>
              </select>
            </div>
          </div>
        )}

        {!hasValidDates && (
          <div
            style={{
              marginTop: '12px',
              padding: '9px 12px',
              borderRadius: '10px',
              background: 'var(--bg-amber-soft)',
              color: '#92400e',
              fontSize: '0.83rem',
              display: 'flex',
              alignItems: 'center',
              gap: '7px'
            }}
          >
            <Calendar size={15} />
            <span>Select a valid check-in and check-out date range to compute live stay totals.</span>
          </div>
        )}
      </div>

      {loading ? (
        <RoomCardSkeletonGrid count={6} />
      ) : rooms.length === 0 ? (
        <div className="card empty-state">
          <Search size={34} color="#94a3b8" />
          <h3 style={{ fontSize: '1.1rem' }}>No rooms match your current filters</h3>
          <p style={{ maxWidth: '460px', fontSize: '0.88rem' }}>
            Try widening your price range, clearing selected zones or stay categories, or toggling availability.
          </p>
          <button type="button" className="btn btn-primary btn-sm" onClick={onResetFilters}>
            Clear All Filters
          </button>
        </div>
      ) : (
        <div className="rooms-grid">
          {rooms.map((room, idx) => {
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

      {comparedRooms.length > 0 && (
        <div className="compare-tray">
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <GitCompare size={17} color="#0d9488" />
            <strong>{comparedRooms.length} room(s) selected for comparison</strong>
            <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
              ({comparedRooms.map((r) => `${r.hotelId} ${r.roomId}`).join(', ')})
            </span>
          </div>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setCompareIds([])}>
              <X size={14} />
              <span>Clear</span>
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setCompareOpen(true)}>
              Compare Side-by-Side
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
        initialGuests={prefillBooking?.guestsCount}
        initialRequests={prefillBooking?.specialRequests}
        isSaved={selectedRoom ? savedSet.has(`${selectedRoom.hotelId}:${selectedRoom.roomId}`) : false}
        onToggleSave={handleToggleSave}
        onClose={() => setSelectedRoom(null)}
        onSuccess={onBookingChanged}
        onNavigateBookings={() => navigate('/bookings')}
      />
    </div>
  );
}
