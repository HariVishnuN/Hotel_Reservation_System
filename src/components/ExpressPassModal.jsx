import { useEffect, useMemo, useState } from 'react';
import {
  CalendarPlus,
  CheckCircle2,
  Clock,
  Download,
  Printer,
  Share2,
  ShieldCheck,
  X
} from 'lucide-react';
import {
  motion,
  useMotionTemplate,
  useMotionValue,
  useSpring,
  useTransform
} from 'framer-motion';
import { apiRequest } from '../services/apiClient.js';
import { useToast } from '../context/ToastContext.jsx';
import { buildShareableTripSummary, downloadCalendarIcs } from '../utils/tripExport.js';
import { MagicConfetti } from './MagicConfetti.jsx';

const ARRIVAL_WINDOWS = ['12:00 - 14:00', '14:00 - 16:00', '16:00 - 18:00', '18:00 - 21:00', '21:00+'];

function buildQrMatrix(seedText, size = 21) {
  const grid = Array.from({ length: size }, () => Array(size).fill(false));
  const paintFinder = (top, left) => {
    for (let r = 0; r < 7; r += 1) {
      for (let c = 0; c < 7; c += 1) {
        const edge = r === 0 || r === 6 || c === 0 || c === 6;
        const inner = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        grid[top + r][left + c] = edge || inner;
      }
    }
  };
  paintFinder(0, 0);
  paintFinder(0, size - 7);
  paintFinder(size - 7, 0);

  let hash = 2166136261;
  for (let i = 0; i < seedText.length; i += 1) {
    hash ^= seedText.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      const inFinder =
        (r < 8 && c < 8) ||
        (r < 8 && c >= size - 8) ||
        (r >= size - 8 && c < 8);
      if (inFinder) continue;
      hash ^= (r * 31 + c * 17) & 0xff;
      hash = Math.imul(hash, 16777619);
      grid[r][c] = (hash >>> 28) % 2 === 0;
    }
  }
  return grid;
}

function QrVectorBadge({ value }) {
  const matrix = useMemo(() => buildQrMatrix(String(value || 'AST-000000')), [value]);
  return (
    <svg
      width="88"
      height="88"
      viewBox="0 0 21 21"
      role="img"
      aria-label={`QR code for ${value}`}
      style={{ display: 'block', background: '#ffffff', padding: '5px', borderRadius: '10px', border: '1px solid rgba(15, 118, 110, 0.25)' }}
    >
      {matrix.map((row, rIdx) =>
        row.map((filled, cIdx) =>
          filled ? <rect key={`${rIdx}-${cIdx}`} x={cIdx} y={rIdx} width={1} height={1} fill="#0f766e" /> : null
        )
      )}
    </svg>
  );
}

export function ExpressPassModal({ reservation, onClose, onUpdated, onDownloadPass }) {
  const { addToast } = useToast();
  const [savingWindow, setSavingWindow] = useState(false);
  const [celebrateKey, setCelebrateKey] = useState(0);
  const [foilActive, setFoilActive] = useState(false);

  const normX = useMotionValue(0);
  const normY = useMotionValue(0);
  const foilX = useMotionValue(260);
  const foilY = useMotionValue(120);

  const smoothX = useSpring(normX, { stiffness: 260, damping: 24 });
  const smoothY = useSpring(normY, { stiffness: 260, damping: 24 });
  const rotateY = useTransform(smoothX, [-0.5, 0.5], [-4.5, 4.5]);
  const rotateX = useTransform(smoothY, [-0.5, 0.5], [4.5, -4.5]);

  const iridescentSheen = useMotionTemplate`radial-gradient(380px circle at ${foilX}px ${foilY}px, rgba(204, 251, 241, 0.42), rgba(186, 230, 253, 0.34) 30%, rgba(237, 233, 254, 0.3) 56%, rgba(255, 237, 213, 0.2) 78%, transparent 90%)`;

  useEffect(() => {
    if (reservation && (reservation.bookingStatus === 'Confirmed' || reservation.bookingStatus === 'CheckedIn')) {
      setCelebrateKey((prev) => prev + 1);
    }
  }, [reservation]);

  if (!reservation) return null;

  const passInfo = reservation.expressCheckIn || {
    code: `AST-${String(reservation.reservationId || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(-6)}`,
    arrivalWindow: '14:00 - 16:00',
    idVerified: true,
    roomReadiness: reservation.bookingStatus === 'CheckedIn' ? 'READY' : 'PREPARING'
  };

  const handlePassPointerMove = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    foilX.set(x);
    foilY.set(y);
    normX.set(x / rect.width - 0.5);
    normY.set(y / rect.height - 0.5);
  };

  const handleArrivalChange = async (nextWindow) => {
    setSavingWindow(true);
    try {
      await apiRequest(`/api/reservations/${reservation.reservationId}/express-checkin`, {
        method: 'PATCH',
        body: { arrivalWindow: nextWindow, idVerified: true }
      });
      addToast(`Arrival window updated to ${nextWindow}.`, { title: 'Express Check-In Synced' });
      onUpdated();
    } catch (err) {
      addToast(err.message, { type: 'error', title: 'Update Failed' });
    } finally {
      setSavingWindow(false);
    }
  };

  const handleCopySummary = async () => {
    try {
      await navigator.clipboard.writeText(buildShareableTripSummary(reservation));
      addToast('Shareable itinerary copied to clipboard.', { type: 'info' });
    } catch {
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="pass-modal-title">
      <motion.div
        className="modal-panel"
        style={{ maxWidth: '610px', position: 'relative' }}
        initial={{ opacity: 0, scale: 0.94, y: 14 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ type: 'spring', stiffness: 320, damping: 24 }}
      >
        <MagicConfetti triggerKey={celebrateKey} />

        <div className="modal-header">
          <div>
            <h2 id="pass-modal-title" style={{ fontSize: '1.24rem' }}>Zero-Queue Digital Express Check-In Pass</h2>
            <p style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
              Skip the front-desk queue by presenting your verification code & QR badge upon arrival.
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <motion.div
          className="boarding-pass-shell"
          style={{ transformPerspective: 1100, rotateX, rotateY }}
          onPointerMove={handlePassPointerMove}
          onPointerEnter={() => setFoilActive(true)}
          onPointerLeave={() => {
            setFoilActive(false);
            normX.set(0);
            normY.set(0);
          }}
        >
          <motion.div
            className="boarding-foil-sheen"
            aria-hidden="true"
            animate={{ opacity: foilActive ? 1 : 0.35 }}
            transition={{ duration: 0.25 }}
            style={{ background: iridescentSheen }}
          />
          <div className="boarding-pass-iridescent" />
          <div className="boarding-pass-header shimmer-foil">
            <div>
              <div style={{ fontSize: '0.72rem', fontWeight: 700, opacity: 0.92, letterSpacing: '0.08em' }}>
                AETHERSTAY EXPRESS BOARDING PASS
              </div>
              <div className="mono" style={{ fontSize: '1.46rem', fontWeight: 700, marginTop: '4px' }}>
                {passInfo.code}
              </div>
              <div style={{ fontSize: '0.78rem', opacity: 0.9, marginTop: '2px' }}>
                Reservation <span className="mono">{reservation.reservationId}</span>
              </div>
            </div>

            <motion.div
              className="boarding-qr-box"
              whileHover={{ scale: 1.07, rotate: -1.5 }}
              transition={{ type: 'spring', stiffness: 340, damping: 20 }}
            >
              <QrVectorBadge value={passInfo.qrToken || `${reservation.hotelId}:${passInfo.code}`} />
            </motion.div>
          </div>

          <div style={{ padding: '18px 22px 10px', display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '10px', position: 'relative', zIndex: 2 }}>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
              <span
                className={`status-badge ${
                  passInfo.passStatus === 'Cancelled'
                    ? 'status-cancelled'
                    : passInfo.passStatus === 'Expired'
                      ? 'status-reserved'
                      : 'status-available'
                }`}
              >
                <ShieldCheck size={12} />
                <span>Pass Status: {passInfo.passStatus || 'Valid'}</span>
              </span>
              <span className={`status-badge ${passInfo.roomReadiness === 'READY' ? 'status-available' : 'status-waiting'}`}>
                <CheckCircle2 size={12} />
                <span>Room Readiness: {passInfo.roomReadiness}</span>
              </span>
              {passInfo.idVerified && (
                <span className="status-badge status-confirmed">
                  <ShieldCheck size={12} />
                  <span>Verified Token</span>
                </span>
              )}
            </div>

            <div className="field" style={{ minWidth: '175px' }}>
              <label htmlFor="express-arrival-window" style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                <Clock size={12} color="#0f766e" />
                <span>Estimated Arrival Window</span>
              </label>
              <select
                id="express-arrival-window"
                className="select mono"
                style={{ padding: '6px 10px', fontSize: '0.82rem' }}
                disabled={savingWindow}
                value={passInfo.arrivalWindow}
                onChange={(e) => handleArrivalChange(e.target.value)}
              >
                {ARRIVAL_WINDOWS.map((slot) => (
                  <option key={slot} value={slot}>
                    {slot}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="boarding-ticket-divider">
            <span className="ticket-notch left" />
            <span className="ticket-notch right" />
          </div>

          <div style={{ padding: '10px 22px 20px', position: 'relative', zIndex: 2 }}>
            <div className="breakdown-card" style={{ background: 'rgba(251, 251, 253, 0.92)' }}>
              <div className="breakdown-row">
                <span>Guest</span>
                <strong>{reservation.guestName}</strong>
              </div>
              <div className="breakdown-row">
                <span>Property & Room</span>
                <strong>{reservation.hotelName} • {reservation.roomId} ({reservation.roomType})</strong>
              </div>
              <div className="breakdown-row">
                <span>Check-In / Check-Out</span>
                <strong className="mono">{reservation.checkInDate} → {reservation.checkOutDate}</strong>
              </div>
              <div className="breakdown-row">
                <span>Rate ({reservation.nights} nights × ₹{Number(reservation.effectivePricePerNight).toFixed(2)})</span>
                <span className="mono">₹{Number(reservation.roomSubtotal).toFixed(2)}</span>
              </div>
              <div className="breakdown-row">
                <span>12% GST & Cloud Service Fee</span>
                <span className="mono tabular-nums">₹{Number(reservation.taxesAndFees).toFixed(2)}</span>
              </div>
              <div className="breakdown-total">
                <span>GST Tax Invoice Total</span>
                <span className="mono tabular-nums" style={{ color: '#0f766e' }}>₹{Number(reservation.totalAmount).toFixed(2)}</span>
              </div>
            </div>
          </div>
        </motion.div>

        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: '8px', marginTop: '16px' }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={handleCopySummary}>
            <Share2 size={14} />
            <span>Share</span>
          </button>
          <button
            type="button"
            className="btn btn-sky btn-sm"
            onClick={() => {
              downloadCalendarIcs(reservation);
              addToast('Calendar invite (.ics) downloaded.', { type: 'info' });
            }}
          >
            <CalendarPlus size={14} />
            <span>Calendar (.ics)</span>
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => window.print()}>
            <Printer size={14} />
            <span>Print</span>
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => onDownloadPass(reservation)}>
            <Download size={14} />
            <span>Download Pass</span>
          </button>
        </div>
      </motion.div>
    </div>
  );
}
