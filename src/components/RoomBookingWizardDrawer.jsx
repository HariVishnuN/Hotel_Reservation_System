import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BedDouble,
  BellRing,
  CalendarPlus,
  CheckCircle2,
  Copy,
  Lock,
  Share2,
  Sparkles,
  Users,
  X
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { apiRequest } from '../services/apiClient.js';
import { getRoomImage } from '../data/media.js';
import { SmartImage } from './SmartImage.jsx';
import { buildShareableTripSummary, downloadCalendarIcs } from '../utils/tripExport.js';
import { RaceConditionArena } from './RaceConditionArena.jsx';
import { MagicConfetti } from './MagicConfetti.jsx';

function calculateNights(checkIn, checkOut) {
  if (!checkIn || !checkOut || checkOut <= checkIn) return 0;
  return Math.round((Date.parse(`${checkOut}T00:00:00Z`) - Date.parse(`${checkIn}T00:00:00Z`)) / 86400000);
}

export function RoomBookingWizardDrawer({
  room,
  initialCheckIn,
  initialCheckOut,
  initialGuests,
  initialRequests,
  isSaved = false,
  onToggleSave,
  onClose,
  onSuccess,
  onNavigateBookings
}) {
  const { user } = useAuth();
  const { addToast } = useToast();

  const [step, setStep] = useState(1);
  const [checkInDate, setCheckInDate] = useState(initialCheckIn);
  const [checkOutDate, setCheckOutDate] = useState(initialCheckOut);
  const [guestsCount, setGuestsCount] = useState(1);
  const [guestName, setGuestName] = useState(user?.fullName || '');
  const [specialRequests, setSpecialRequests] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [conflictMessage, setConflictMessage] = useState('');
  const [confirmation, setConfirmation] = useState(null);
  const [showArena, setShowArena] = useState(false);
  const [celebrateKey, setCelebrateKey] = useState(0);
  const [idempotencyKey, setIdempotencyKey] = useState('');

  useEffect(() => {
    if (!room) return;
    setStep(1);
    setCheckInDate(initialCheckIn);
    setCheckOutDate(initialCheckOut);
    setGuestsCount(Math.min(initialGuests || 2, room.roomCapacity || 1));
    setGuestName(user?.fullName || '');
    setSpecialRequests(initialRequests || '');
    setConflictMessage('');
    setConfirmation(null);
    setShowArena(false);
    setIdempotencyKey(`idem-${room.hotelId}-${room.roomId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`);
    apiRequest(`/api/rooms/${room.hotelId}/${room.roomId}/view`, { method: 'POST' }).catch(() => {});
  }, [room, initialCheckIn, initialCheckOut, initialGuests, initialRequests, user]);

  const nights = useMemo(() => calculateNights(checkInDate, checkOutDate), [checkInDate, checkOutDate]);

  const breakdown = useMemo(() => {
    if (!room) return null;
    const baseRate = room.pricesPerNight ?? room.pricePerNight;
    const safeNights = Math.max(1, nights);
    const baseSubtotal = Number((baseRate * safeNights).toFixed(2));
    const roomSubtotal = Number((room.effectivePricePerNight * safeNights).toFixed(2));
    const dynamicAdjustment = Number((roomSubtotal - baseSubtotal).toFixed(2));
    const taxesAndFees = Number((roomSubtotal * 0.12).toFixed(2));
    const totalAmount = Number((roomSubtotal + taxesAndFees).toFixed(2));
    return {
      nights: safeNights,
      basePricePerNight: baseRate,
      effectivePricePerNight: room.effectivePricePerNight,
      dynamicPricingLabel: room.dynamicPricingLabel,
      baseSubtotal,
      dynamicAdjustment,
      roomSubtotal,
      taxesAndFees,
      totalAmount
    };
  }, [room, nights]);

  if (!room || !breakdown) return null;

  const handleConfirmBooking = async () => {
    if (nights <= 0) {
      addToast('Check-out date must be after check-in date.', { type: 'warning' });
      return;
    }
    setSubmitting(true);
    setConflictMessage('');
    try {
      const res = await apiRequest('/api/reservations', {
        method: 'POST',
        headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {},
        body: {
          hotelId: room.hotelId,
          roomId: room.roomId,
          checkInDate,
          checkOutDate,
          guestsCount: Number(guestsCount),
          guestName: guestName.trim() || user?.fullName,
          specialRequests: specialRequests.trim(),
          ...(idempotencyKey ? { idempotencyKey } : {})
        }
      });
      setConfirmation(res);
      setStep(3);
      setCelebrateKey((prev) => prev + 1);
      addToast(`Reservation ${res.reservation.reservationId} confirmed!`, {
        title: 'Booking Confirmed'
      });
      onSuccess();
    } catch (err) {
      if (err.status === 409) {
        setConflictMessage(err.message);
        addToast(err.message, { type: 'warning', title: 'Concurrency / Date Conflict' });
      } else {
        addToast(err.message, { type: 'error', title: 'Booking Failed' });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleJoinWaitlistFromConflict = async () => {
    setSubmitting(true);
    try {
      const res = await apiRequest('/api/waitlist', {
        method: 'POST',
        body: {
          hotelId: room.hotelId,
          roomId: room.roomId,
          roomType: room.roomType,
          checkInDate,
          checkOutDate
        }
      });
      addToast(`Waitlist alert ${res.entry.waitlistId} registered.`, {
        type: 'info',
        title: 'Added to Waitlist'
      });
      onSuccess();
      onClose();
    } catch (err) {
      addToast(err.message, { type: 'error', title: 'Waitlist Failed' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyId = async (id) => {
    try {
      await navigator.clipboard.writeText(id);
      addToast('Reservation ID copied to clipboard.', { type: 'info' });
    } catch {
    }
  };

  return (
    <div className="drawer-backdrop" role="dialog" aria-modal="true" aria-labelledby="wizard-title">
      <div className="drawer-panel">
        <MagicConfetti triggerKey={celebrateKey} />
        <div className="modal-header">
          <div>
            <span className="room-id-tag">
              {room.hotelId} • {room.roomId}
            </span>
            <h2 id="wizard-title" style={{ fontSize: '1.28rem', marginTop: '8px' }}>
              {room.title}
            </h2>
            <p style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
              {room.hotelName} ({room.hotelCity}) • {room.roomType}
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close drawer">
            <X size={16} />
          </button>
        </div>

        <div className="step-indicator" style={{ marginBottom: '18px' }}>
          <span className={`step-pill ${step === 1 ? 'active' : 'done'}`}>1. Dates & Room</span>
          <span className={`step-pill ${step === 2 ? 'active' : step > 2 ? 'done' : ''}`}>2. Price & Guest</span>
          <span className={`step-pill ${step === 3 ? 'done' : ''}`}>3. Confirmation</span>
        </div>

        {step === 1 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div style={{ borderRadius: '14px', overflow: 'hidden', height: '190px', border: '1px solid var(--border-light)' }}>
              <SmartImage
                src={getRoomImage(room)}
                alt={room.title}
                fallbackTitle={room.title}
                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
              />
            </div>

            <p style={{ fontSize: '0.88rem', color: 'var(--text-secondary)' }}>{room.description}</p>

            <div className="room-meta-row">
              <span className="room-meta-item">
                <BedDouble size={15} color="#0d9488" />
                <strong>{room.roomType}</strong>
              </span>
              <span className="room-meta-item">
                <Users size={15} color="#0284c7" />
                <span>Capacity: {room.roomCapacity} guests</span>
              </span>
              <span className={`pricing-badge ${room.dynamicPricingTier || 'standard'}`}>
                <Sparkles size={11} />
                <span>{room.dynamicPricingLabel}</span>
              </span>
              {room.demandPulse && (
                <span className="facility-pill" style={{ background: room.demandPulse === 'High Demand' ? '#ffedd5' : '#ccfbf1', color: room.demandPulse === 'High Demand' ? '#9a3412' : '#0f766e', fontWeight: 700 }}>
                  {room.demandPulse}
                </span>
              )}
              {onToggleSave && (
                <button
                  type="button"
                  className={`compare-toggle-btn ${isSaved ? 'active' : ''}`}
                  onClick={() => onToggleSave(room)}
                >
                  <BellRing size={12} />
                  <span>{isSaved ? 'Watching Rate Drops' : 'Watch Rate & Availability'}</span>
                </button>
              )}
            </div>

            <div className="facilities-list">
              {room.facilities.map((fac) => (
                <span key={fac} className="facility-pill">
                  {fac}
                </span>
              ))}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              <div className="field">
                <label htmlFor="wiz-checkin">Check-in Date</label>
                <input
                  id="wiz-checkin"
                  className="input"
                  type="date"
                  value={checkInDate}
                  onChange={(e) => setCheckInDate(e.target.value)}
                />
              </div>

              <div className="field">
                <label htmlFor="wiz-checkout">Check-out Date</label>
                <input
                  id="wiz-checkout"
                  className="input"
                  type="date"
                  min={checkInDate || undefined}
                  value={checkOutDate}
                  onChange={(e) => setCheckOutDate(e.target.value)}
                />
              </div>
            </div>

            <div className="field">
              <label htmlFor="wiz-guests">Number of Guests (Max {room.roomCapacity})</label>
              <select
                id="wiz-guests"
                className="select"
                value={guestsCount}
                onChange={(e) => setGuestsCount(Number(e.target.value))}
              >
                {Array.from({ length: room.roomCapacity }).map((_, idx) => (
                  <option key={idx + 1} value={idx + 1}>
                    {idx + 1} Guest{idx > 0 ? 's' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="breakdown-card">
              <div className="breakdown-row">
                <span>Nightly Rate</span>
                <strong className="mono">₹{room.effectivePricePerNight} / night</strong>
              </div>
              <div className="breakdown-total">
                <span>Estimated Stay ({Math.max(1, nights)} nights incl. tax)</span>
                <span className="mono" style={{ color: 'var(--accent-teal-hover)' }}>₹{breakdown.totalAmount.toFixed(2)}</span>
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <button
                type="button"
                className="btn btn-sky btn-sm"
                style={{ alignSelf: 'flex-start' }}
                onClick={() => setShowArena((prev) => !prev)}
              >
                <Lock size={14} />
                <span>{showArena ? 'Hide Race Condition Arena' : 'Open Concurrency & Double-Booking Simulator'}</span>
              </button>
              {showArena && (
                <RaceConditionArena
                  lockedHotelId={room.hotelId}
                  lockedRoomId={room.roomId}
                  compact
                />
              )}
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button type="button" className="btn btn-secondary" onClick={onClose}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={nights <= 0}
                onClick={() => setStep(2)}
              >
                <span>Continue to Guest & Price Review</span>
                <ArrowRight size={15} />
              </button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '15px' }}>
            {conflictMessage && (
              <div
                style={{
                  background: 'var(--bg-amber-soft)',
                  border: '1px solid #fde68a',
                  borderRadius: '12px',
                  padding: '12px 14px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px'
                }}
              >
                <div style={{ fontSize: '0.86rem', color: '#92400e', fontWeight: 600 }}>{conflictMessage}</div>
                <button
                  type="button"
                  className="btn btn-sky btn-sm"
                  onClick={handleJoinWaitlistFromConflict}
                  disabled={submitting}
                  style={{ alignSelf: 'flex-start' }}
                >
                  <BellRing size={14} />
                  <span>Join Waitlist for {checkInDate} → {checkOutDate}</span>
                </button>
              </div>
            )}

            <div className="field">
              <label htmlFor="wiz-guest-name">Primary Guest Name</label>
              <input
                id="wiz-guest-name"
                className="input"
                type="text"
                value={guestName}
                onChange={(e) => setGuestName(e.target.value)}
                required
              />
            </div>

            <div className="field">
              <label htmlFor="wiz-requests">Special Requests (Optional)</label>
              <textarea
                id="wiz-requests"
                className="textarea"
                rows={2}
                placeholder="Late arrival, quiet floor, airport transfer..."
                value={specialRequests}
                onChange={(e) => setSpecialRequests(e.target.value)}
              />
            </div>

            <div className="breakdown-card">
              <div style={{ fontSize: '0.76rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
                Itemized Stay Price Breakdown
              </div>
              <div className="breakdown-row">
                <span>Stay Window</span>
                <strong>{checkInDate} → {checkOutDate} ({breakdown.nights} nights)</strong>
              </div>
              <div className="breakdown-row">
                <span>Base Rate ({breakdown.nights} × ₹{breakdown.basePricePerNight})</span>
                <span className="mono">₹{breakdown.baseSubtotal.toFixed(2)}</span>
              </div>
              {breakdown.dynamicAdjustment !== 0 && (
                <div className="breakdown-row">
                  <span>{breakdown.dynamicPricingLabel}</span>
                  <span className="mono" style={{ color: breakdown.dynamicAdjustment > 0 ? '#b45309' : '#059669' }}>
                    {breakdown.dynamicAdjustment > 0 ? '+' : '-'}₹{Math.abs(breakdown.dynamicAdjustment).toFixed(2)}
                  </span>
                </div>
              )}
              <div className="breakdown-row">
                <span>Room Subtotal ({breakdown.nights} × ₹{breakdown.effectivePricePerNight})</span>
                <span className="mono">₹{breakdown.roomSubtotal.toFixed(2)}</span>
              </div>
              <div className="breakdown-row">
                <span>12% GST & Cloud Service Fee</span>
                <span className="mono tabular-nums">₹{breakdown.taxesAndFees.toFixed(2)}</span>
              </div>
              <div className="breakdown-total">
                <span>Total Amount (incl. 12% GST)</span>
                <span className="mono tabular-nums" style={{ color: 'var(--accent-teal-hover)' }}>₹{breakdown.totalAmount.toFixed(2)}</span>
              </div>
            </div>

            <div
              style={{
                background: 'var(--bg-teal-soft)',
                border: '1px solid var(--accent-teal-border)',
                borderRadius: '10px',
                padding: '10px 12px',
                fontSize: '0.77rem',
                color: 'var(--text-secondary)',
                display: 'flex',
                flexDirection: 'column',
                gap: '4px'
              }}
            >
              <strong>Booking & Cancellation Policy</strong>
              <span>Free self-cancellation prior to check-in with automatic room release & full credit refund. Check-in {room.checkInTime || '14:00'} • Check-out {room.checkOutTime || '11:00'}.</span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '7px', fontSize: '0.79rem', color: 'var(--text-muted)' }}>
              <Lock size={13} color="#0d9488" />
              <span>Protected by atomic date-overlap exclusion & per-room concurrency lock.</span>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px' }}>
              <button type="button" className="btn btn-secondary" onClick={() => setStep(1)}>
                <ArrowLeft size={15} />
                <span>Back</span>
              </button>
              <button type="button" className="btn btn-primary" disabled={submitting} onClick={handleConfirmBooking}>
                {submitting ? 'Confirming Atomically...' : 'Confirm & Generate Pass'}
              </button>
            </div>
          </div>
        )}

        {step === 3 && confirmation && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div
              style={{
                background: 'var(--bg-emerald-soft)',
                border: '1px solid #a7f3d0',
                borderRadius: '14px',
                padding: '16px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '12px'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <CheckCircle2 size={24} color="#059669" />
                <div>
                  <div style={{ fontSize: '0.75rem', color: '#047857', fontWeight: 700 }}>CONFIRMED RESERVATION ID</div>
                  <div style={{ fontFamily: 'var(--font-display)', fontSize: '1.18rem', fontWeight: 800 }}>
                    {confirmation.reservation.reservationId}
                  </div>
                </div>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => handleCopyId(confirmation.reservation.reservationId)}
              >
                <Copy size={14} />
                <span>Copy</span>
              </button>
            </div>

            <div className="breakdown-card">
              <div className="breakdown-row">
                <span>Guest</span>
                <strong>{confirmation.reservation.guestName}</strong>
              </div>
              <div className="breakdown-row">
                <span>Room</span>
                <strong>{confirmation.reservation.hotelName} • {confirmation.reservation.roomId}</strong>
              </div>
              <div className="breakdown-row">
                <span>Dates</span>
                <strong>{confirmation.reservation.checkInDate} → {confirmation.reservation.checkOutDate}</strong>
              </div>
              <div className="breakdown-row">
                <span>Express Check-In Pass</span>
                <strong className="mono" style={{ color: '#0f766e' }}>
                  {confirmation.reservation.expressCheckIn?.code || `AST-${String(confirmation.reservation.reservationId).slice(-6)}`} • {confirmation.reservation.expressCheckIn?.roomReadiness || 'READY'}
                </strong>
              </div>
              <div className="breakdown-row">
                <span>12% GST Invoice Breakdown</span>
                <span className="mono tabular-nums">
                  ₹{confirmation.itemizedBreakdown.roomSubtotal.toFixed(2)} + ₹{confirmation.itemizedBreakdown.taxesAndFees.toFixed(2)} GST
                </span>
              </div>
              <div className="breakdown-total">
                <span>Total Confirmed (incl. GST)</span>
                <span className="mono tabular-nums" style={{ color: 'var(--accent-teal-hover)' }}>
                  ₹{confirmation.itemizedBreakdown.totalAmount.toFixed(2)}
                </span>
              </div>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: '8px' }}>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-sky btn-sm"
                  onClick={() => {
                    downloadCalendarIcs(confirmation.reservation);
                    addToast('Calendar invite (.ics) downloaded.', { type: 'info' });
                  }}
                >
                  <CalendarPlus size={14} />
                  <span>Add to Calendar</span>
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(buildShareableTripSummary(confirmation.reservation));
                      addToast('Printable GST receipt & trip summary copied!', { type: 'info' });
                    } catch {
                    }
                  }}
                >
                  <Share2 size={14} />
                  <span>Copy GST Receipt</span>
                </button>
              </div>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => {
                  onClose();
                  onNavigateBookings();
                }}
              >
                Open Digital Pass (/my-stays)
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
