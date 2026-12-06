import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  BedDouble,
  Building2,
  ClipboardList,
  Database,
  Download,
  Plus,
  RefreshCw,
  Server,
  ShieldAlert,
  TrendingUp
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { useRouter } from '../router/RouterContext.jsx';
import { apiRequest, downloadReportFile } from '../services/apiClient.js';
import { Breadcrumbs } from '../components/Breadcrumbs.jsx';
import { KpiSkeletonGrid } from '../components/Skeletons.jsx';
import { AnimatedNumber } from '../components/AnimatedNumber.jsx';
import { RaceConditionArena } from '../components/RaceConditionArena.jsx';
import { AdminActivityRadar } from '../components/AdminActivityRadar.jsx';
import { YieldAutopilotPanel } from '../components/YieldAutopilotPanel.jsx';
import { CreateHotelModal } from '../components/CreateHotelModal.jsx';

export function AnalyticsPage({ hotels, onDataMutated }) {
  const { isAdmin, isStaffOrAdmin } = useAuth();
  const { addToast } = useToast();
  const { navigate } = useRouter();

  const [hotelScope, setHotelScope] = useState('ALL');
  const [auditActionFilter, setAuditActionFilter] = useState('ALL');
  const [loading, setLoading] = useState(true);
  const [analytics, setAnalytics] = useState(null);
  const [health, setHealth] = useState(null);
  const [auditLogs, setAuditLogs] = useState([]);
  const [allRooms, setAllRooms] = useState([]);
  const [hotelModalOpen, setHotelModalOpen] = useState(false);

  const loadAnalyticsData = useCallback(async () => {
    if (!isStaffOrAdmin) return;
    setLoading(true);
    try {
      const qs = hotelScope !== 'ALL' ? `?hotelId=${encodeURIComponent(hotelScope)}` : '';
      const roomParams = new URLSearchParams();
      if (hotelScope !== 'ALL') roomParams.set('hotelId', hotelScope);
      if (isAdmin) roomParams.set('scope', 'mine');
      const roomQs = roomParams.toString() ? `?${roomParams.toString()}` : '';
      const auditParams = new URLSearchParams();
      if (hotelScope !== 'ALL') auditParams.set('hotelId', hotelScope);
      if (auditActionFilter !== 'ALL') auditParams.set('action', auditActionFilter);

      const [analyticsRes, healthRes, auditRes, roomsRes] = await Promise.all([
        apiRequest(`/api/analytics${qs}`),
        apiRequest('/api/health'),
        apiRequest(`/api/audit-logs?${auditParams.toString()}`),
        apiRequest(`/api/rooms${roomQs}`)
      ]);
      setAnalytics(analyticsRes);
      setHealth(healthRes);
      setAuditLogs(auditRes.logs || []);
      setAllRooms(roomsRes.rooms || []);
    } catch (err) {
      addToast(err.message, { type: 'error', title: 'Analytics Load Failed' });
    } finally {
      setLoading(false);
    }
  }, [hotelScope, auditActionFilter, isStaffOrAdmin, isAdmin, addToast]);

  useEffect(() => {
    loadAnalyticsData();
  }, [loadAnalyticsData]);

  if (!isStaffOrAdmin) {
    return (
      <div className="page-transition">
        <Breadcrumbs items={[{ label: 'Cloud Analytics & Telemetry' }]} />
        <div className="card empty-state" style={{ padding: '56px 24px' }}>
          <ShieldAlert size={38} color="#e11d48" />
          <h2>Staff or Admin Role Required</h2>
          <p>Cloud analytics, API telemetry, and audit logs are restricted to Staff and Admin roles.</p>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => navigate('/dashboard')}>
            Return to Overview
          </button>
        </div>
      </div>
    );
  }

  const handleToggleDynamicPricing = async (hotelId, currentEnabled) => {
    try {
      await apiRequest(`/api/hotels/${hotelId}/pricing`, {
        method: 'PATCH',
        body: { occupancyPricingEnabled: !currentEnabled }
      });
      addToast(`Dynamic pricing ${!currentEnabled ? 'enabled' : 'paused'} for ${hotelId}.`, {
        title: 'Pricing Rule Updated'
      });
      loadAnalyticsData();
      onDataMutated();
    } catch (err) {
      addToast(err.message, { type: 'error' });
    }
  };

  const handleExport = async (format) => {
    try {
      await downloadReportFile(
        `/api/analytics/export?hotelId=${encodeURIComponent(hotelScope)}&format=${format}`,
        `aetherstay-analytics-${hotelScope.toLowerCase()}.${format}`
      );
      addToast(`Downloaded ${format.toUpperCase()} operations & revenue report.`, {
        title: 'Export Complete'
      });
      loadAnalyticsData();
    } catch (err) {
      addToast(err.message, { type: 'error', title: 'Export Failed' });
    }
  };

  const maxPropertyRevenue = Math.max(
    1,
    ...(analytics?.byProperty || []).map((p) => Number(p.revenue || 0))
  );

  const maxTypeRevenue = Math.max(
    1,
    ...(analytics?.byRoomType || []).map((t) => Number(t.revenue || 0))
  );

  const uniqueActions = Array.from(new Set(auditLogs.map((l) => l.action)));

  return (
    <div className="page-transition" style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <Breadcrumbs items={[{ label: 'Cloud Analytics, Telemetry & Audit Logs' }]} />

      <div
        className="card panel-card"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '14px',
          background: 'linear-gradient(120deg, #ffffff 0%, #f0f9ff 65%, #f0fdfa 100%)'
        }}
      >
        <div>
          <h1 style={{ fontSize: '1.38rem' }}>Cloud Analytics, Telemetry & Audit Governance</h1>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>
            Big Data occupancy & revenue metrics, live Cloud Gateway latency telemetry, and immutable audit trail.
          </p>
        </div>

        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <select
            aria-label="Filter analytics by Hotel ID"
            className="select"
            style={{ width: 'auto' }}
            value={hotelScope}
            onChange={(e) => setHotelScope(e.target.value)}
          >
            <option value="ALL">All Properties</option>
            {hotels.map((h) => (
              <option key={h.hotelId} value={h.hotelId}>
                {h.hotelId} — {h.city}
              </option>
            ))}
          </select>

          {isAdmin && (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setHotelModalOpen(true)}>
              <Building2 size={14} />
              <span>+ New Hotel</span>
            </button>
          )}

          <button type="button" className="btn btn-secondary btn-sm" onClick={loadAnalyticsData}>
            <RefreshCw size={14} />
            <span>Refresh</span>
          </button>

          <button type="button" className="btn btn-sky btn-sm" onClick={() => handleExport('csv')}>
            <Download size={14} />
            <span>Export CSV</span>
          </button>

          <button type="button" className="btn btn-secondary btn-sm" onClick={() => handleExport('json')}>
            <Download size={14} />
            <span>Export JSON</span>
          </button>
        </div>
      </div>

      {isAdmin && hotels.length === 0 && !loading ? (
        <div
          className="card empty-state glass-panel"
          style={{
            padding: '52px 24px',
            background: 'linear-gradient(135deg, rgba(255,255,255,0.92), rgba(204,251,241,0.38) 55%, rgba(224,242,254,0.38))'
          }}
        >
          <Building2 size={42} color="#0f766e" />
          <h2>Create Your First Hotel to Unlock Owner Analytics</h2>
          <p style={{ maxWidth: '500px', fontSize: '0.9rem' }}>
            Multi-tenant ownership isolation ensures you only see telemetry, guest activity funnels, and yield performance for properties you own.
          </p>
          <button type="button" className="btn btn-primary" onClick={() => setHotelModalOpen(true)}>
            <Plus size={16} />
            <span>+ Create Your First Hotel</span>
          </button>
        </div>
      ) : loading && !analytics ? (
        <KpiSkeletonGrid count={4} />
      ) : analytics && (
        <>
          <div className="kpi-grid">
            <div className="card spotlight-card kpi-card stagger-reveal" style={{ '--stagger-index': 0 }}>
              <div className="kpi-label">
                <span>Network Occupancy</span>
                <TrendingUp size={15} color="#0d9488" />
              </div>
              <div className="kpi-value">
                <AnimatedNumber value={analytics.summary.occupancyPercent} suffix="%" />
              </div>
              <div className="kpi-sub">
                {analytics.summary.occupiedRooms} Occupied • {analytics.summary.reservedRooms} Reserved •{' '}
                {analytics.summary.maintenanceRooms} Maint.
              </div>
            </div>

            <div className="card spotlight-card kpi-card stagger-reveal" style={{ '--stagger-index': 1 }}>
              <div className="kpi-label">
                <span>Total Revenue</span>
                <BarChart3 size={15} color="#0284c7" />
              </div>
              <div className="kpi-value">
                <AnimatedNumber value={analytics.summary.totalRevenue} prefix="₹" />
              </div>
              <div className="kpi-sub">
                Dynamic Pricing Lift:{' '}
                <strong className="mono" style={{ color: analytics.summary.dynamicLiftRevenue >= 0 ? '#059669' : '#0284c7' }}>
                  {analytics.summary.dynamicLiftRevenue >= 0 ? '+' : '-'}₹
                  {Math.abs(analytics.summary.dynamicLiftRevenue).toFixed(2)}
                </strong>
              </div>
            </div>

            <div className="card spotlight-card kpi-card stagger-reveal" style={{ '--stagger-index': 2 }}>
              <div className="kpi-label">
                <span>ADR / RevPAR</span>
                <BedDouble size={15} color="#0d9488" />
              </div>
              <div className="kpi-value">
                <AnimatedNumber value={analytics.summary.adr} prefix="₹" />{' '}
                <span style={{ fontSize: '0.95rem', color: 'var(--text-muted)' }}>
                  / <AnimatedNumber value={analytics.summary.revpar} prefix="₹" />
                </span>
              </div>
              <div className="kpi-sub">Average Daily Rate & Revenue Per Available Room</div>
            </div>

            <div className="card spotlight-card kpi-card stagger-reveal" style={{ '--stagger-index': 3 }}>
              <div className="kpi-label">
                <span>Cloud Gateway Latency</span>
                <Activity size={15} color="#0284c7" />
              </div>
              <div className="kpi-value">
                <AnimatedNumber value={analytics.telemetry.avgLatencyMs} suffix="ms" />{' '}
                <span style={{ fontSize: '0.95rem', color: 'var(--text-muted)' }}>
                  / p95 {analytics.telemetry.p95LatencyMs}ms
                </span>
              </div>
              <div className="kpi-sub">
                {analytics.telemetry.rateLimiter.totalAllowed} served •{' '}
                {analytics.telemetry.rateLimiter.totalThrottled} throttled (429)
              </div>
            </div>
          </div>

          <div className="console-grid">
            <div className="card panel-card">
              <div className="panel-title">
                <span>Revenue & Occupancy by Property</span>
                <span className="room-id-tag">{analytics.byProperty.length} Hubs</span>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                {analytics.byProperty.map((prop) => (
                  <div
                    key={prop.hotelId}
                    style={{
                      padding: '12px 14px',
                      borderRadius: '12px',
                      border: '1px solid var(--border-light)',
                      background: 'var(--bg-alabaster)'
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <div>
                        <strong>{prop.name}</strong> <span className="room-id-tag">{prop.hotelId}</span>{' '}
                        <span className="facility-pill">{prop.stayCategory} • {prop.zone}</span>
                      </div>
                      <button
                        type="button"
                        className={`btn btn-sm ${prop.occupancyPricingEnabled ? 'btn-sky' : 'btn-secondary'}`}
                        onClick={() => handleToggleDynamicPricing(prop.hotelId, prop.occupancyPricingEnabled)}
                      >
                        Dynamic Pricing: {prop.occupancyPricingEnabled ? 'ON' : 'PAUSED'}
                      </button>
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', color: 'var(--text-muted)', margin: '8px 0 6px' }}>
                      <span>Occupancy: <strong>{prop.occupancyPercent}%</strong></span>
                      <span>Revenue: <strong className="mono">₹{prop.revenue.toLocaleString()}</strong> • ADR ₹{prop.adr}</span>
                    </div>

                    <div className="bar-track">
                      <div
                        className="bar-fill"
                        style={{ width: `${Math.max(6, Math.round((prop.revenue / maxPropertyRevenue) * 100))}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="card panel-card">
              <div className="panel-title">
                <span>Revenue Share by Room Type</span>
                <BarChart3 size={17} color="#0d9488" />
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginBottom: '16px' }}>
                {analytics.byRoomType.map((item) => (
                  <div key={item.roomType}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.83rem', marginBottom: '4px' }}>
                      <span>
                        <strong>{item.roomType}</strong> ({item.inventoryCount} rooms • {item.bookingsCount} bookings)
                      </span>
                      <strong className="mono">₹{item.revenue.toLocaleString()}</strong>
                    </div>
                    <div className="bar-track">
                      <div
                        className="bar-fill"
                        style={{
                          width: `${Math.max(4, Math.round((item.revenue / maxTypeRevenue) * 100))}%`,
                          background: 'linear-gradient(90deg, #0284c7, #0d9488)'
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '8px' }}>
                {Object.entries(analytics.bookingStatusCounts).map(([statusKey, count]) => (
                  <div key={statusKey} className="breakdown-card" style={{ padding: '10px', textAlign: 'center' }}>
                    <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>{statusKey}</span>
                    <strong style={{ fontSize: '1.1rem' }}>{count}</strong>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="console-grid">
            <div className="card panel-card">
              <div className="panel-title">
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Server size={17} color="#0284c7" />
                  <span>Live Cloud Gateway Health & Layer Telemetry</span>
                </div>
                <span className={`cloud-pill ${health?.mode === 'cloud' ? 'live' : ''}`} style={{ display: 'inline-flex' }}>
                  <span className="cloud-dot" />
                  <span>
                    {health?.status === 'ok'
                      ? `${health.mode === 'cloud' ? 'Live Cloud' : 'Emulator'} • ${health.region || 'local'}`
                      : 'Checking'}
                  </span>
                </span>
              </div>

              {health && (
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                    gap: '10px',
                    marginBottom: '12px'
                  }}
                >
                  <div className="breakdown-card" style={{ padding: '10px 12px', background: 'var(--bg-emerald-soft)' }}>
                    <span style={{ fontSize: '0.73rem', color: '#047857', fontWeight: 700 }}>
                      MongoDB Atlas ({health.mongodb?.latencyMs ?? '-'}ms)
                    </span>
                    <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', wordBreak: 'break-word' }}>
                      {health.mongodb?.cluster || 'local-emulator'} • {health.roomsCount ?? 0} rooms
                    </span>
                  </div>
                  <div className="breakdown-card" style={{ padding: '10px 12px', background: 'var(--bg-sky-soft)' }}>
                    <span style={{ fontSize: '0.73rem', color: 'var(--accent-sky-hover)', fontWeight: 700 }}>
                      Supabase Cloud ({health.supabase?.latencyMs ?? '-'}ms)
                    </span>
                    <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', wordBreak: 'break-word' }}>
                      {health.supabase?.host || 'local-emulator'} • {health.reservationsCount ?? 0} bookings
                    </span>
                  </div>
                </div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '10px', marginBottom: '14px' }}>
                <div className="breakdown-card" style={{ padding: '10px 12px' }}>
                  <span style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>MongoDB Ops</span>
                  <strong style={{ fontSize: '1.15rem' }}>{analytics.telemetry.layerDistribution.mongodb}</strong>
                </div>
                <div className="breakdown-card" style={{ padding: '10px 12px' }}>
                  <span style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Supabase Ops</span>
                  <strong style={{ fontSize: '1.15rem' }}>{analytics.telemetry.layerDistribution.supabase}</strong>
                </div>
                <div className="breakdown-card" style={{ padding: '10px 12px' }}>
                  <span style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Hybrid Joins</span>
                  <strong style={{ fontSize: '1.15rem' }}>{analytics.telemetry.layerDistribution.hybrid}</strong>
                </div>
              </div>

              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Method & Endpoint</th>
                      <th>Layer</th>
                      <th>Status</th>
                      <th>Latency</th>
                    </tr>
                  </thead>
                  <tbody>
                    {analytics.telemetry.recentEvents.slice(0, 8).map((ev, idx) => (
                      <tr key={idx}>
                        <td style={{ fontSize: '0.8rem' }}>
                          <strong>{ev.method}</strong> {ev.endpoint}
                        </td>
                        <td>
                          <span className="facility-pill">{ev.dataLayer}</span>
                        </td>
                        <td>{ev.statusCode}</td>
                        <td>{ev.latencyMs}ms</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="card panel-card">
              <div className="panel-title">
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <ClipboardList size={17} color="#0d9488" />
                  <span>Immutable Audit Log</span>
                </div>
                <select
                  aria-label="Filter audit logs by action"
                  className="select"
                  style={{ width: 'auto', padding: '6px 10px', fontSize: '0.8rem' }}
                  value={auditActionFilter}
                  onChange={(e) => setAuditActionFilter(e.target.value)}
                >
                  <option value="ALL">All Actions</option>
                  {uniqueActions.map((act) => (
                    <option key={act} value={act}>
                      {act}
                    </option>
                  ))}
                </select>
              </div>

              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Action</th>
                      <th>Actor</th>
                      <th>Entity</th>
                      <th>Time</th>
                    </tr>
                  </thead>
                  <tbody>
                    {auditLogs.slice(0, 12).map((log) => (
                      <tr key={log.id}>
                        <td>
                          <strong style={{ fontSize: '0.78rem' }}>{log.action}</strong>
                        </td>
                        <td>
                          <div>{log.actorEmail}</div>
                          <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                            {String(log.actorRole || '').toUpperCase()}
                          </div>
                        </td>
                        <td style={{ fontSize: '0.78rem' }}>{log.entityId}</td>
                        <td style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                          {new Date(log.createdAt).toLocaleTimeString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <AdminActivityRadar hotelScope={hotelScope} />

          <YieldAutopilotPanel
            hotels={hotels}
            rooms={allRooms}
            onUpdated={() => {
              loadAnalyticsData();
              onDataMutated();
            }}
          />

          <div className="card glass-panel panel-card">
            <RaceConditionArena rooms={allRooms} />
          </div>
        </>
      )}

      <CreateHotelModal
        isOpen={hotelModalOpen}
        onClose={() => setHotelModalOpen(false)}
        onCreated={(createdHotel) => {
          setHotelScope(createdHotel.hotelId);
          loadAnalyticsData();
          onDataMutated();
        }}
      />
    </div>
  );
}
