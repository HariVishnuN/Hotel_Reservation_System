import {
  BedDouble,
  BellRing,
  Building2,
  CheckCircle2,
  GitCompare,
  Heart,
  Layers,
  MapPin,
  Sparkles,
  Users
} from 'lucide-react';
import { getRoomImage } from '../data/media.js';
import { formatInr } from '../utils/formatting.js';
import { SmartImage } from './SmartImage.jsx';
import { TiltSpotlightCard } from './TiltSpotlightCard.jsx';
import { AnimatedNumber } from './AnimatedNumber.jsx';

function statusBadgeClass(status) {
  return `status-badge status-${String(status || '').toLowerCase().replace(/\s+/g, '')}`;
}

function demandPulseStyle(pulse) {
  if (pulse === 'High Demand') {
    return { background: '#ffedd5', color: '#9a3412', border: '1px solid #fed7aa' };
  }
  if (pulse === 'Value Window') {
    return { background: '#ccfbf1', color: '#0f766e', border: '1px solid #99f6e4' };
  }
  if (pulse === 'Balanced') {
    return { background: '#e0f2fe', color: '#0369a1', border: '1px solid #bae6fd' };
  }
  return { background: '#f4f4f8', color: '#475569', border: '1px solid #e2e8f0' };
}

export function RoomCard({
  room,
  index = 0,
  hasDateRange,
  isSaved,
  isCompared,
  onToggleSave,
  onToggleCompare,
  onReserve,
  onJoinWaitlist
}) {
  const baseRate = room.pricesPerNight ?? room.pricePerNight;
  const dynamicAdjusted = room.effectivePricePerNight !== baseRate;

  return (
    <TiltSpotlightCard
      as="article"
      className="card glass-panel room-card stagger-reveal"
      style={{ '--stagger-index': Math.min(index, 12) }}
    >
      <div className="room-photo-wrap aspect-16-10">
        <SmartImage
          src={getRoomImage(room)}
          alt={`${room.title} - ${room.roomType}`}
          fallbackTitle={room.title}
          className="ken-burns-img"
        />
        <div className="media-overlay-badge">
          <span className="room-id-tag">
            {room.hotelId} • {room.roomId}
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <button
              type="button"
              className={`icon-pill-btn ${isSaved ? 'active' : ''}`}
              onClick={() => onToggleSave(room)}
              aria-label={isSaved ? 'Remove from saved stays' : 'Save stay & price alerts'}
              title={isSaved ? 'Saved in Shortlist (alerts active)' : 'Save stay & enable price-drop alerts'}
            >
              <Heart size={14} fill={isSaved ? 'currentColor' : 'none'} />
            </button>
            <span className={statusBadgeClass(room.roomStatus)}>{room.roomStatus}</span>
          </div>
        </div>
      </div>

      <div className="room-card-body">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '4px', flexWrap: 'wrap' }}>
              <span className="facility-pill" style={{ background: 'var(--bg-sky-soft)', color: 'var(--accent-sky-hover)' }}>
                <Building2 size={10} style={{ marginRight: '4px', verticalAlign: 'middle' }} />
                {room.stayCategory || 'Hotel'}
              </span>
              <span className="facility-pill">{room.zone || room.hotelZone}</span>
              <span className="facility-pill" style={{ ...demandPulseStyle(room.demandPulse), fontWeight: 700 }}>
                {room.demandPulse || 'Standard Rate'}
              </span>
            </div>
            <h3 style={{ fontSize: '1.08rem', fontWeight: 700 }}>{room.title}</h3>
            <div style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '0.8rem', color: 'var(--text-muted)', marginTop: '2px' }}>
              <MapPin size={13} color="#0d9488" />
              <span>
                {room.hotelName} • {room.area ? `${room.area}, ` : ''}{room.city || room.hotelCity}
              </span>
            </div>
          </div>
          <span className={`pricing-badge ${room.dynamicPricingTier || 'standard'}`}>
            <Sparkles size={11} />
            <span>{room.dynamicPricingLabel}</span>
          </span>
        </div>

        <p className="room-desc">{room.description}</p>

        {(room.landmark || room.nearbyLandmarks) && (
          <div style={{ fontSize: '0.76rem', color: 'var(--accent-sky-hover)', fontWeight: 500 }}>
            {room.landmark || room.nearbyLandmarks}
          </div>
        )}

        <div className="room-meta-row">
          <span className="room-meta-item">
            <BedDouble size={15} color="#0d9488" />
            <strong>{room.roomType}</strong>
          </span>
          <span className="room-meta-item">
            <Users size={15} color="#0284c7" />
            <span>Up to {room.roomCapacity} guests</span>
          </span>
          <span className="room-meta-item">
            <Layers size={15} color="#64748b" />
            <span>Floor {room.floor}</span>
          </span>
        </div>

        <div className="facilities-list">
          {room.facilities.map((fac) => (
            <span key={fac} className="facility-pill">
              {fac}
            </span>
          ))}
        </div>

        <div
          style={{
            fontSize: '0.79rem',
            padding: '8px 11px',
            borderRadius: '10px',
            background: room.isAvailableForDates ? 'var(--bg-teal-soft)' : 'var(--bg-amber-soft)',
            color: room.isAvailableForDates ? 'var(--accent-teal-hover)' : '#b45309',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
            fontWeight: 500
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            <CheckCircle2 size={14} />
            <span>{room.availabilityReason}</span>
          </span>
          <button
            type="button"
            className={`compare-toggle-btn ${isCompared ? 'active' : ''}`}
            onClick={() => onToggleCompare(room)}
          >
            <GitCompare size={12} />
            <span>{isCompared ? 'Comparing' : 'Compare'}</span>
          </button>
        </div>

        <div className="room-pricing-box">
          <div>
            <div className="mono-nums">
              {dynamicAdjusted && <span className="price-strike">₹{baseRate}</span>}
              <span className="price-main">
                <AnimatedNumber value={room.effectivePricePerNight} prefix="₹" />
              </span>
              <span className="price-unit"> / night</span>
            </div>
            {hasDateRange && room.stayBreakdown && (
              <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: '3px' }}>
                {room.stayBreakdown.nights} nights:{' '}
                <strong className="mono tabular-nums">{formatInr(room.stayBreakdown.totalAmount, { decimals: 2 })}</strong> incl. 12% GST
              </div>
            )}
          </div>

          <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
            <button
              type="button"
              className={`btn btn-sm ${isSaved ? 'btn-sky' : 'btn-secondary'}`}
              onClick={() => onToggleSave(room)}
              title={isSaved ? 'Watching rate & availability drops' : '1-click Watch Rate & Availability'}
            >
              <BellRing size={13} />
              <span>{isSaved ? 'Watching' : 'Watch Rate'}</span>
            </button>
            {room.isAvailableForDates ? (
              <button type="button" className="btn btn-primary" onClick={() => onReserve(room)}>
                View & Book
              </button>
            ) : (
              <button type="button" className="btn btn-sky" onClick={() => onJoinWaitlist(room)}>
                <BellRing size={15} />
                <span>Join Waitlist</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </TiltSpotlightCard>
  );
}
