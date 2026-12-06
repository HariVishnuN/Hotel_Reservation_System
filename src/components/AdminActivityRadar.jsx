import { useCallback, useEffect, useState } from 'react';
import { Activity, Eye, QrCode, RefreshCw, Sparkles, TicketCheck } from 'lucide-react';
import { apiRequest } from '../services/apiClient.js';
import { AnimatedNumber } from './AnimatedNumber.jsx';

const EVENT_TYPE_META = {
  ALL: { label: 'All Events', color: '#0f766e' },
  ROOM_VIEWED: { label: 'Room Views', color: '#0284c7' },
  CONCIERGE_MATCHED: { label: 'Concierge AI', color: '#7c3aed' },
  BOOKING_CREATED: { label: 'Bookings', color: '#059669' },
  WAITLIST_JOINED: { label: 'Waitlist Joined', color: '#d97706' },
  WAITLIST_PROMOTED: { label: 'Promoted', color: '#0d9488' },
  WAITLIST_CLAIMED: { label: 'Claimed', color: '#059669' },
  EXPRESS_CHECKIN_VERIFIED: { label: 'Check-In Pass', color: '#0f766e' },
  BOOKING_CANCELLED: { label: 'Cancelled', color: '#dc2626' }
};

export function AdminActivityRadar({ hotelScope = 'ALL' }) {
  const [eventFilter, setEventFilter] = useState('ALL');
  const [loading, setLoading] = useState(true);
  const [events, setEvents] = useState([]);
  const [funnel, setFunnel] = useState({
    views: 0,
    conciergeMatches: 0,
    bookings: 0,
    checkIns: 0
  });

  const loadActivity = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (hotelScope && hotelScope !== 'ALL') params.set('hotelId', hotelScope);
      if (eventFilter && eventFilter !== 'ALL') params.set('eventType', eventFilter);
      const res = await apiRequest(`/api/admin/activity?${params.toString()}`);
      setEvents(res.events || []);
      if (res.funnel) setFunnel(res.funnel);
    } catch {
    } finally {
      setLoading(false);
    }
  }, [hotelScope, eventFilter]);

  useEffect(() => {
    loadActivity();
  }, [loadActivity]);

  const maxStage = Math.max(1, funnel.views, funnel.conciergeMatches, funnel.bookings, funnel.checkIns);
  const stages = [
    { key: 'views', label: 'Room Views', count: funnel.views, icon: Eye, color: '#0284c7', bg: 'var(--aura-sky)' },
    { key: 'concierge', label: 'Concierge Matches', count: funnel.conciergeMatches, icon: Sparkles, color: '#7c3aed', bg: 'var(--aura-lavender)' },
    { key: 'bookings', label: 'Bookings Confirmed', count: funnel.bookings, icon: TicketCheck, color: '#059669', bg: 'var(--aura-mint)' },
    { key: 'checkIns', label: 'Express Check-Ins', count: funnel.checkIns, icon: QrCode, color: '#0f766e', bg: 'var(--aura-peach)' }
  ];

  return (
    <div className="card glass-panel panel-card">
      <div className="panel-title">
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Activity size={17} color="#0f766e" />
          <span>My Hotel Guest Activity Radar & Conversion Funnel</span>
        </div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={loadActivity} disabled={loading}>
          <RefreshCw size={13} />
          <span>{loading ? 'Refreshing...' : 'Refresh Radar'}</span>
        </button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '12px', marginBottom: '16px' }}>
        {stages.map((stage) => {
          const Icon = stage.icon;
          const pct = Math.max(8, Math.round((stage.count / maxStage) * 100));
          return (
            <div
              key={stage.key}
              style={{
                background: 'rgba(255,255,255,0.88)',
                border: '1px solid var(--border-light)',
                borderRadius: '14px',
                padding: '12px 14px',
                display: 'flex',
                flexDirection: 'column',
                gap: '8px'
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)', fontWeight: 600 }}>{stage.label}</span>
                <span style={{ width: '24px', height: '24px', borderRadius: '8px', background: stage.bg, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                  <Icon size={13} color={stage.color} />
                </span>
              </div>
              <strong style={{ fontSize: '1.35rem', fontFamily: 'var(--font-display)' }}>
                <AnimatedNumber value={stage.count} />
              </strong>
              <div className="bar-track" style={{ height: '6px' }}>
                <div className="bar-fill" style={{ width: `${pct}%`, background: stage.color }} />
              </div>
            </div>
          );
        })}
      </div>

      <div className="chip-group" style={{ marginBottom: '14px' }}>
        {Object.entries(EVENT_TYPE_META).map(([key, meta]) => (
          <button
            key={key}
            type="button"
            className={`filter-chip ${eventFilter === key ? 'selected' : ''}`}
            onClick={() => setEventFilter(key)}
          >
            {meta.label}
          </button>
        ))}
      </div>

      {events.length === 0 ? (
        <div className="empty-state" style={{ padding: '24px' }}>
          <p style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
            No guest interactions recorded yet for this property scope. Guest searches, room drawer opens, bookings, waitlists, and Express Pass check-ins will appear live here.
          </p>
        </div>
      ) : (
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Event</th>
                <th>Property & Room</th>
                <th>Guest</th>
                <th>Details</th>
                <th>Value</th>
                <th>Time</th>
              </tr>
            </thead>
            <tbody>
              {events.slice(0, 18).map((ev) => {
                const meta = EVENT_TYPE_META[ev.eventType] || { label: ev.eventType, color: '#475569' };
                return (
                  <tr key={ev.id}>
                    <td>
                      <span className="facility-pill" style={{ color: meta.color, fontWeight: 700 }}>
                        {meta.label}
                      </span>
                    </td>
                    <td>
                      <strong>{ev.hotelId}</strong>
                      {ev.roomNumber && <span style={{ color: 'var(--text-muted)' }}> • {ev.roomNumber}</span>}
                    </td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{ev.guestName || 'Guest'}</div>
                      {ev.guestEmail && (
                        <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>{ev.guestEmail}</div>
                      )}
                    </td>
                    <td style={{ fontSize: '0.8rem', maxWidth: '280px' }}>{ev.summary}</td>
                    <td className="mono" style={{ fontWeight: 600 }}>
                      {ev.amount !== null && ev.amount !== undefined ? `₹${Number(ev.amount).toLocaleString('en-IN')}` : '—'}
                    </td>
                    <td style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                      {new Date(ev.createdAt).toLocaleTimeString()}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
