import { useEffect, useMemo, useState } from 'react';
import { Gauge, Sliders, Sparkles, TrendingUp, Zap } from 'lucide-react';
import { apiRequest } from '../services/apiClient.js';
import { useToast } from '../context/ToastContext.jsx';

export function YieldAutopilotPanel({ hotels, rooms, onUpdated }) {
  const { addToast } = useToast();
  const [selectedHotelId, setSelectedHotelId] = useState(hotels?.[0]?.hotelId || '');
  const [enabled, setEnabled] = useState(true);
  const [highThreshold, setHighThreshold] = useState(65);
  const [surgePercent, setSurgePercent] = useState(15);
  const [lowThreshold, setLowThreshold] = useState(25);
  const [discountPercent, setDiscountPercent] = useState(10);
  const [simOccPercent, setSimOccPercent] = useState(72);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!hotels?.length) return;
    if (!selectedHotelId || !hotels.some((h) => h.hotelId === selectedHotelId)) {
      setSelectedHotelId(hotels[0].hotelId);
    }
  }, [hotels, selectedHotelId]);

  const activeHotel = useMemo(
    () => hotels.find((h) => h.hotelId === selectedHotelId) || hotels?.[0] || null,
    [hotels, selectedHotelId]
  );

  useEffect(() => {
    if (!activeHotel) return;
    const rule = activeHotel.yieldAutopilot || {};
    setEnabled(rule.enabled !== false && activeHotel.occupancyPricingEnabled !== false);
    setHighThreshold(Number(rule.highOccupancyThreshold ?? 65));
    setSurgePercent(Number(rule.surgePercent ?? 15));
    setLowThreshold(Number(rule.lowOccupancyThreshold ?? 25));
    setDiscountPercent(Number(rule.discountPercent ?? 10));
    setSimOccPercent(Number(activeHotel.occupancy?.occupancyPercent ?? 50));
  }, [activeHotel]);

  const hotelRooms = useMemo(
    () => (rooms || []).filter((r) => r.hotelId === activeHotel?.hotelId),
    [rooms, activeHotel]
  );

  const simulation = useMemo(() => {
    let factor = 1;
    let tierLabel = 'Standard Demand (0%)';
    if (!enabled) {
      factor = 1;
      tierLabel = 'Autopilot Paused (Fixed)';
    } else if (simOccPercent >= highThreshold && surgePercent > 0) {
      factor = 1 + surgePercent / 100;
      tierLabel = `Peak Surge (+${surgePercent}%)`;
    } else if (simOccPercent <= lowThreshold && discountPercent > 0) {
      factor = Math.max(0.5, 1 - discountPercent / 100);
      tierLabel = `Value Fill Boost (-${discountPercent}%)`;
    }

    const previewRooms = hotelRooms.slice(0, 6).map((room) => {
      const base = Number(room.pricesPerNight ?? room.pricePerNight ?? 0);
      const projected = Math.round((base * factor + Number.EPSILON) * 100) / 100;
      return {
        roomId: room.roomId,
        roomType: room.roomType,
        base,
        projected
      };
    });

    const baseSum = hotelRooms.reduce((sum, r) => sum + Number(r.pricesPerNight ?? r.pricePerNight ?? 0), 0);
    const projectedSum = Math.round((baseSum * factor + Number.EPSILON) * 100) / 100;
    const lift = Math.round((projectedSum - baseSum + Number.EPSILON) * 100) / 100;

    return { factor, tierLabel, previewRooms, baseSum, projectedSum, lift };
  }, [enabled, simOccPercent, highThreshold, surgePercent, lowThreshold, discountPercent, hotelRooms]);

  if (!activeHotel) return null;

  const handleApplyRules = async () => {
    if (lowThreshold >= highThreshold) {
      addToast('Low occupancy threshold must be below high occupancy threshold.', { type: 'warning' });
      return;
    }
    setSaving(true);
    try {
      await apiRequest(`/api/hotels/${activeHotel.hotelId}/yield-autopilot`, {
        method: 'POST',
        body: {
          highOccupancyThreshold: Number(highThreshold),
          surgePercent: Number(surgePercent),
          lowOccupancyThreshold: Number(lowThreshold),
          discountPercent: Number(discountPercent),
          enabled: Boolean(enabled)
        }
      });
      addToast(`Yield Autopilot rules calibrated for ${activeHotel.name}.`, { title: 'Autopilot Updated' });
      onUpdated?.();
    } catch (err) {
      addToast(err.message, { type: 'error', title: 'Autopilot Update Failed' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="card glass-panel panel-card"
      style={{
        background: 'linear-gradient(135deg, rgba(255,255,255,0.92) 0%, rgba(204,251,241,0.34) 52%, rgba(224,242,254,0.36) 100%)'
      }}
    >
      <div className="panel-title">
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Zap size={17} color="#0f766e" />
          <span>Autonomous Yield & Demand Surge Autopilot</span>
        </div>

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
          <select
            aria-label="Select property for yield autopilot"
            className="select"
            style={{ width: 'auto', padding: '6px 12px', fontSize: '0.82rem' }}
            value={activeHotel.hotelId}
            onChange={(e) => setSelectedHotelId(e.target.value)}
          >
            {hotels.map((h) => (
              <option key={h.hotelId} value={h.hotelId}>
                {h.hotelId} — {h.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            className={`status-pill-btn ${enabled ? 'active' : ''}`}
            onClick={() => setEnabled((prev) => !prev)}
          >
            {enabled ? 'Autopilot Active' : 'Paused'}
          </button>
        </div>
      </div>

      <div className="console-grid">
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.8rem', fontWeight: 700, color: 'var(--text-secondary)' }}>
            <Sliders size={14} color="#0f766e" />
            <span>Dynamic Pricing Triggers</span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
            <div className="field">
              <label>Surge Above Occupancy ({highThreshold}%)</label>
              <input
                type="range"
                min="40"
                max="95"
                value={highThreshold}
                onChange={(e) => setHighThreshold(Number(e.target.value))}
              />
            </div>
            <div className="field">
              <label>Surge Uplift (+{surgePercent}%)</label>
              <input
                type="range"
                min="0"
                max="50"
                value={surgePercent}
                onChange={(e) => setSurgePercent(Number(e.target.value))}
              />
            </div>
            <div className="field">
              <label>Discount Below Occupancy ({lowThreshold}%)</label>
              <input
                type="range"
                min="5"
                max="40"
                value={lowThreshold}
                onChange={(e) => setLowThreshold(Number(e.target.value))}
              />
            </div>
            <div className="field">
              <label>Quiet Season Promo (-{discountPercent}%)</label>
              <input
                type="range"
                min="0"
                max="40"
                value={discountPercent}
                onChange={(e) => setDiscountPercent(Number(e.target.value))}
              />
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginTop: '4px' }}>
            <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
              Current occupancy: <strong className="mono">{activeHotel.occupancy?.occupancyPercent ?? 0}%</strong> ({hotelRooms.length} rooms)
            </span>
            <button type="button" className="btn btn-primary btn-sm" disabled={saving} onClick={handleApplyRules}>
              <Sparkles size={14} />
              <span>{saving ? 'Applying...' : 'Apply Autopilot Rules'}</span>
            </button>
          </div>
        </div>

        <div
          style={{
            background: 'rgba(255,255,255,0.88)',
            border: '1px solid var(--border-light)',
            borderRadius: '14px',
            padding: '14px 16px',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px'
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '0.82rem', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
              <Gauge size={14} color="#0284c7" />
              Before vs. After Yield Simulator
            </span>
            <span className="facility-pill" style={{ background: simulation.lift >= 0 ? 'var(--bg-emerald-soft)' : 'var(--bg-amber-soft)' }}>
              {simulation.tierLabel}
            </span>
          </div>

          <div className="field">
            <label style={{ fontSize: '0.76rem' }}>Simulate Property Occupancy: <strong className="mono">{simOccPercent}%</strong></label>
            <input
              type="range"
              min="0"
              max="100"
              value={simOccPercent}
              onChange={(e) => setSimOccPercent(Number(e.target.value))}
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px' }}>
            <div className="telemetry-tile">
              <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>Before (Base Sum)</span>
              <strong className="mono" style={{ fontSize: '0.96rem' }}>₹{simulation.baseSum.toFixed(0)}/nt</strong>
            </div>
            <div className="telemetry-tile">
              <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>After (Projected)</span>
              <strong className="mono" style={{ fontSize: '0.96rem', color: '#0f766e' }}>₹{simulation.projectedSum.toFixed(0)}/nt</strong>
            </div>
            <div className="telemetry-tile">
              <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>Nightly Lift</span>
              <strong className="mono" style={{ fontSize: '0.96rem', color: simulation.lift >= 0 ? '#059669' : '#b45309' }}>
                <TrendingUp size={12} style={{ marginRight: '3px', verticalAlign: 'middle' }} />
                {simulation.lift >= 0 ? '+' : '-'}₹{Math.abs(simulation.lift).toFixed(0)}
              </strong>
            </div>
          </div>

          {simulation.previewRooms.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
              {simulation.previewRooms.map((r) => (
                <span key={r.roomId} className="facility-pill" style={{ fontSize: '0.72rem' }}>
                  <strong>{r.roomId}</strong>: <span className="mono">₹{r.base} → ₹{r.projected}</span>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
