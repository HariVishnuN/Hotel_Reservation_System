import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Award,
  BedDouble,
  Bell,
  Building2,
  CalendarCheck2,
  Heart,
  MapPin,
  Search,
  Sparkles,
  Star,
  TrendingUp
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { useRouter } from '../router/RouterContext.jsx';
import { getHotelImage } from '../data/media.js';
import { Breadcrumbs } from '../components/Breadcrumbs.jsx';
import { SmartImage } from '../components/SmartImage.jsx';
import { KpiSkeletonGrid } from '../components/Skeletons.jsx';
import { AnimatedNumber } from '../components/AnimatedNumber.jsx';
import { ConciergeBar } from '../components/ConciergeBar.jsx';
import { TiltSpotlightCard } from '../components/TiltSpotlightCard.jsx';

const ZONES = ['ALL', 'South Zone', 'Central & East', 'North Goa', 'Western Coast', 'Heritage & Hills'];
const STAY_CATEGORIES = ['ALL', 'Hotel', 'Inn', 'Heritage Hotel'];

export function DashboardPage({
  hotels,
  rooms,
  reservations,
  savedStays,
  filters,
  onUpdateFilters,
  onSelectRecommendation,
  loading
}) {
  const { user, loyalty, isStaffOrAdmin } = useAuth();
  const { navigate } = useRouter();

  const [quickSearch, setQuickSearch] = useState(filters.search || '');
  const [selectedZone, setSelectedZone] = useState(filters.zone || 'ALL');
  const [selectedCategory, setSelectedCategory] = useState(filters.stayCategory || 'ALL');
  const [selectedCityArea, setSelectedCityArea] = useState(filters.cityArea || 'ALL');
  const [quickCheckIn, setQuickCheckIn] = useState(filters.checkIn);
  const [quickCheckOut, setQuickCheckOut] = useState(filters.checkOut);
  const [quickGuests, setQuickGuests] = useState(filters.minCapacity || '2');

  const cityAreaOptions = useMemo(() => {
    const unique = new Set();
    hotels.forEach((h) => {
      if (h.city) unique.add(h.city);
      if (h.area) unique.add(h.area);
    });
    return ['ALL', ...Array.from(unique)];
  }, [hotels]);

  const metrics = useMemo(() => {
    const totalRooms = hotels.reduce((sum, h) => sum + (h.occupancy?.totalRooms || 0), 0);
    const availableRooms = hotels.reduce((sum, h) => sum + (h.occupancy?.availableCount || 0), 0);
    const avgOccupancy = hotels.length
      ? Math.round(hotels.reduce((sum, h) => sum + (h.occupancy?.occupancyPercent || 0), 0) / hotels.length)
      : 0;
    const activeBookings = reservations.filter(
      (r) => r.bookingStatus === 'Confirmed' || r.bookingStatus === 'CheckedIn'
    ).length;
    return { totalRooms, availableRooms, avgOccupancy, activeBookings };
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
    let list = hotels;
    if (selectedZone !== 'ALL') {
      list = list.filter((h) => h.zone === selectedZone);
    }
    if (selectedCategory !== 'ALL') {
      list = list.filter((h) => (h.stayCategory || 'Hotel') === selectedCategory);
    }
    if (selectedCityArea !== 'ALL') {
      const areaNeedle = selectedCityArea.toLowerCase();
      list = list.filter((h) => `${h.city} ${h.area}`.toLowerCase().includes(areaNeedle));
    }
    if (quickSearch.trim()) {
      const q = quickSearch.trim().toLowerCase();
      list = list.filter((h) =>
        `${h.hotelId} ${h.name} ${h.stayCategory} ${h.city} ${h.area} ${h.zone} ${h.address} ${h.landmark || h.nearbyLandmarks}`
          .toLowerCase()
          .includes(q)
      );
    }
    return list;
  }, [hotels, selectedZone, selectedCategory, selectedCityArea, quickSearch]);

  const savedAlerts = useMemo(
    () => (savedStays || []).filter((s) => s.lastAlertMessage),
    [savedStays]
  );

  const handleQuickExploreSubmit = (e) => {
    e.preventDefault();
    onUpdateFilters({
      search: quickSearch.trim(),
      zone: selectedZone,
      stayCategory: selectedCategory,
      cityArea: selectedCityArea,
      hotelId: 'ALL',
      checkIn: quickCheckIn,
      checkOut: quickCheckOut,
      minCapacity: quickGuests
    });
    navigate('/rooms');
  };

  return (
    <div className="page-transition">
      <Breadcrumbs items={[{ label: 'Cloud Overview & Zone Hubs' }]} />

      <div className="hero-banner hero-editorial">
        <div>
          <div className="hero-eyebrow">
            <Sparkles size={13} />
            <span>Welcome back, {user?.fullName}</span>
          </div>
          <h1 className="hero-title">Multi-Zone Hotels, Inns & Heritage Stays</h1>
          <p className="hero-subtitle">
            Explore {hotels.length} curated properties and {metrics.totalRooms} live rooms across Chennai ECR/OMR, Bengaluru Indiranagar/Whitefield, North Goa, Mumbai Marine Drive, Mysuru & Ooty.
          </p>
        </div>

        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-primary" onClick={() => navigate('/rooms')}>
            <BedDouble size={16} />
            <span>Explore All Rooms</span>
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => navigate('/bookings')}>
            <CalendarCheck2 size={16} />
            <span>My Digital Passes</span>
          </button>
        </div>
      </div>

      <ConciergeBar
        checkIn={quickCheckIn}
        checkOut={quickCheckOut}
        guests={quickGuests}
        onSelectRecommendation={(rec) =>
          onSelectRecommendation?.({
            hotelId: rec.hotelId,
            roomId: rec.roomId,
            guestsCount: Number(quickGuests || 2),
            checkIn: quickCheckIn,
            checkOut: quickCheckOut
          })
        }
      />

      <form onSubmit={handleQuickExploreSubmit} className="card glass-panel filter-panel" style={{ marginBottom: '22px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', flexWrap: 'wrap', gap: '10px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 700 }}>
            <Search size={17} color="#0d9488" />
            <span>Zone-Wise Filter & Smart Search</span>
          </div>
          <div className="chip-group">
            {ZONES.map((z) => (
              <button
                key={z}
                type="button"
                className={`filter-chip ${selectedZone === z ? 'selected' : ''}`}
                onClick={() => setSelectedZone(z)}
              >
                {z === 'ALL' ? 'All Zones' : z}
              </button>
            ))}
          </div>
        </div>

        <div className="chip-group" style={{ marginBottom: '14px' }}>
          {STAY_CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              className={`filter-chip ${selectedCategory === cat ? 'selected' : ''}`}
              onClick={() => setSelectedCategory(cat)}
            >
              {cat === 'ALL' ? 'All Stay Categories' : cat}
            </button>
          ))}
        </div>

        <div className="filter-grid">
          <div className="field">
            <label htmlFor="ov-search">Landmark, Property, or Keyword</label>
            <input
              id="ov-search"
              className="input"
              type="text"
              placeholder="ECR, ITPL, Assagao, Ooty..."
              value={quickSearch}
              onChange={(e) => setQuickSearch(e.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="ov-cityarea">City / Area</label>
            <select
              id="ov-cityarea"
              className="select"
              value={selectedCityArea}
              onChange={(e) => setSelectedCityArea(e.target.value)}
            >
              {cityAreaOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt === 'ALL' ? 'All Cities & Areas' : opt}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="ov-checkin">Check-in</label>
            <input
              id="ov-checkin"
              className="input"
              type="date"
              value={quickCheckIn}
              onChange={(e) => setQuickCheckIn(e.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="ov-checkout">Check-out</label>
            <input
              id="ov-checkout"
              className="input"
              type="date"
              min={quickCheckIn || undefined}
              value={quickCheckOut}
              onChange={(e) => setQuickCheckOut(e.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="ov-guests">Guests</label>
            <select
              id="ov-guests"
              className="select"
              value={quickGuests}
              onChange={(e) => setQuickGuests(e.target.value)}
            >
              <option value="">Any</option>
              <option value="1">1+ Guest</option>
              <option value="2">2+ Guests</option>
              <option value="3">3+ Guests</option>
              <option value="4">4+ Guests</option>
            </select>
          </div>

          <button type="submit" className="btn btn-primary" style={{ height: '40px' }}>
            <Search size={15} />
            <span>Search Rooms</span>
          </button>
        </div>
      </form>

      {loading && hotels.length === 0 ? (
        <KpiSkeletonGrid count={4} />
      ) : (
        <div className="kpi-grid">
          <div className="card spotlight-card kpi-card stagger-reveal" style={{ '--stagger-index': 0 }}>
            <div className="kpi-label">
              <span>Properties Online</span>
              <Building2 size={15} color="#0d9488" />
            </div>
            <div className="kpi-value">
              <AnimatedNumber value={hotels.length} /> Stays
            </div>
            <div className="kpi-sub">Hotels, Inns & Heritage Hotels</div>
          </div>

          <div className="card spotlight-card kpi-card stagger-reveal" style={{ '--stagger-index': 1 }}>
            <div className="kpi-label">
              <span>Available Rooms</span>
              <BedDouble size={15} color="#0284c7" />
            </div>
            <div className="kpi-value">
              <AnimatedNumber value={metrics.availableRooms} />{' '}
              <span style={{ fontSize: '0.95rem', color: 'var(--text-muted)' }}>/ {metrics.totalRooms}</span>
            </div>
            <div className="kpi-sub">Real-time MongoDB inventory</div>
          </div>

          <div className="card spotlight-card kpi-card stagger-reveal" style={{ '--stagger-index': 2 }}>
            <div className="kpi-label">
              <span>Live Occupancy</span>
              <TrendingUp size={15} color="#0d9488" />
            </div>
            <div className="kpi-value">
              <AnimatedNumber value={metrics.avgOccupancy} suffix="%" />
            </div>
            <div className="kpi-sub">Feeds dynamic demand pricing</div>
          </div>

          <div className="card spotlight-card kpi-card stagger-reveal" style={{ '--stagger-index': 3 }}>
            <div className="kpi-label">
              <span>Active Bookings</span>
              <CalendarCheck2 size={15} color="#0284c7" />
            </div>
            <div className="kpi-value">
              <AnimatedNumber value={metrics.activeBookings} />
            </div>
            <div className="kpi-sub">
              {isStaffOrAdmin ? 'Network Confirmed & CheckedIn' : 'Your active confirmed stays'}
            </div>
          </div>
        </div>
      )}

      {(loyalty || (savedStays && savedStays.length > 0)) && (
        <div className="console-grid" style={{ marginBottom: '24px' }}>
          {loyalty && (
            <div className="card glass-panel spotlight-card panel-card" style={{ background: 'linear-gradient(135deg, rgba(255,255,255,0.9) 0%, rgba(204,251,241,0.45) 100%)' }}>
              <div className="panel-title">
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Award size={18} color="#0d9488" />
                  <span>Cloud Member Tier: {loyalty.tier}</span>
                </div>
                <span className="room-id-tag">
                  <AnimatedNumber value={loyalty.points} /> pts
                </span>
              </div>
              <div style={{ fontSize: '0.83rem', color: 'var(--text-secondary)', marginBottom: '8px' }}>
                {loyalty.nextTier
                  ? `${loyalty.pointsToNext} points to unlock ${loyalty.nextTier} (${loyalty.pendingPoints} pts pending from active stays)`
                  : 'Top tier unlocked — maximum member privileges active!'}
              </div>
              <div className="bar-track" style={{ marginBottom: '12px' }}>
                <div className="bar-fill" style={{ width: `${Math.max(8, loyalty.progressPercent)}%` }} />
              </div>
              <div className="chip-group">
                {loyalty.perks.map((perk) => (
                  <span key={perk} className="facility-pill" style={{ background: '#ffffff', border: '1px solid var(--accent-teal-border)' }}>
                    {perk}
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="card glass-panel spotlight-card panel-card" style={{ background: 'linear-gradient(135deg, rgba(255,255,255,0.9) 0%, rgba(224,242,254,0.45) 55%, rgba(237,233,254,0.35) 100%)' }}>
            <div className="panel-title">
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Heart size={17} color="#e11d48" />
                <span>Saved Stays & Price/Availability Alerts</span>
              </div>
              <span className="room-id-tag">{savedStays?.length || 0} Saved</span>
            </div>
            {(!savedStays || savedStays.length === 0) ? (
              <p style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
                Tap the heart icon on any room in the Explorer to shortlist stays and receive automatic price-drop or availability alerts.
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {savedAlerts.length > 0 && (
                  <div style={{ padding: '8px 11px', borderRadius: '10px', background: 'var(--bg-emerald-soft)', color: '#047857', fontSize: '0.8rem', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <Bell size={14} />
                    <span>{savedAlerts.length} shortlisted stay alert(s) triggered!</span>
                  </div>
                )}
                {savedStays.slice(0, 3).map((s) => (
                  <div
                    key={`${s.hotelId}-${s.roomId}`}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: '10px',
                      padding: '8px 12px',
                      borderRadius: '10px',
                      background: '#ffffff',
                      border: '1px solid var(--border-light)'
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 600, fontSize: '0.86rem' }}>
                        {s.roomTitle} ({s.hotelCity})
                      </div>
                      <div style={{ fontSize: '0.76rem', color: s.lastAlertMessage ? '#059669' : 'var(--text-muted)' }}>
                        {s.lastAlertMessage || `₹${s.currentPricePerNight}/night • ${s.roomStatus}`}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-sky btn-sm"
                      onClick={() => {
                        onUpdateFilters({ hotelId: s.hotelId, zone: 'ALL', stayCategory: 'ALL', cityArea: 'ALL' });
                        navigate(`/rooms?hotelId=${encodeURIComponent(s.hotelId)}`);
                      }}
                    >
                      View
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px', flexWrap: 'wrap', gap: '8px' }}>
        <h2 style={{ fontSize: '1.25rem' }}>
          {selectedZone === 'ALL' ? 'Signature Hotels, Inns & Heritage Hubs' : `${selectedZone} Properties`}
        </h2>
        <span style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
          Showing {visibleHotels.length} of {hotels.length} properties
        </span>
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
                  src={getHotelImage(hotel.hotelId)}
                  alt={`${hotel.name} exterior`}
                  fallbackTitle={hotel.name}
                  className="ken-burns-img"
                />
                <div className="media-overlay-badge">
                  <span className="room-id-tag">
                    {hotel.hotelId} • {hotel.stayCategory || 'Hotel'}
                  </span>
                  <span className={`pricing-badge ${hotel.dynamicPricingStatus?.tier || 'standard'}`} style={{ background: 'rgba(255,255,255,0.94)' }}>
                    <Sparkles size={11} />
                    <span>{hotel.dynamicPricingStatus?.label}</span>
                  </span>
                </div>
              </div>

              <div style={{ padding: '18px 20px 20px', display: 'flex', flexDirection: 'column', gap: '11px', flex: 1 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' }}>
                  <div>
                    <div style={{ fontSize: '0.73rem', fontWeight: 700, color: 'var(--accent-teal-hover)', marginBottom: '3px' }}>
                      {hotel.zone} • {hotel.area}
                    </div>
                    <h3 style={{ fontSize: '1.08rem', fontWeight: 700 }}>{hotel.name}</h3>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '0.81rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                      <MapPin size={13} color="#0d9488" />
                      <span>{hotel.address}</span>
                    </div>
                  </div>
                  <span className="status-badge status-available">
                    <Star size={12} />
                    <span>{hotel.starRating}</span>
                  </span>
                </div>

                {(hotel.landmark || hotel.nearbyLandmarks) && (
                  <div style={{ fontSize: '0.77rem', color: 'var(--accent-sky-hover)', fontWeight: 500 }}>
                    {hotel.landmark || hotel.nearbyLandmarks}
                  </div>
                )}

                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '6px' }}>
                    <span>
                      Occupancy: <strong>{occ}%</strong>
                    </span>
                    <span>
                      <strong>{hotel.occupancy?.availableCount ?? 0}</strong> of {hotel.occupancy?.totalRooms ?? 0} rooms open
                    </span>
                  </div>
                  <div className="bar-track">
                    <div className="bar-fill" style={{ width: `${Math.max(8, occ)}%` }} />
                  </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 'auto', paddingTop: '10px', borderTop: '1px dashed var(--border-light)' }}>
                  <div>
                    <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>Starting Tonight</div>
                    <div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: '1.18rem' }}>
                      {startingPrice ? <AnimatedNumber value={startingPrice} prefix="₹" /> : '—'}{' '}
                      <span style={{ fontSize: '0.78rem', fontWeight: 500, color: 'var(--text-muted)' }}>/ night</span>
                    </div>
                  </div>

                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => {
                      onUpdateFilters({ hotelId: hotel.hotelId, zone: 'ALL', stayCategory: 'ALL', cityArea: 'ALL', search: '' });
                      navigate(`/rooms?hotelId=${encodeURIComponent(hotel.hotelId)}`);
                    }}
                  >
                    <span>Explore Property</span>
                    <ArrowRight size={15} />
                  </button>
                </div>
              </div>
            </TiltSpotlightCard>
          );
        })}
      </div>
    </div>
  );
}
