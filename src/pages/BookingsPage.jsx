import { useEffect, useState } from 'react';
import {
  Award,
  Bell,
  BellRing,
  Calendar,
  CalendarCheck2,
  CheckCircle2,
  Clock,
  Edit3,
  Heart,
  Mail,
  QrCode,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
  XCircle
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { useRouter } from '../router/RouterContext.jsx';
import { apiRequest } from '../services/apiClient.js';
import { Breadcrumbs } from '../components/Breadcrumbs.jsx';
import { TableSkeletonRows } from '../components/Skeletons.jsx';
import { AnimatedNumber } from '../components/AnimatedNumber.jsx';
import { ExpressPassModal } from '../components/ExpressPassModal.jsx';
import { MagicConfetti } from '../components/MagicConfetti.jsx';
import { TiltSpotlightCard } from '../components/TiltSpotlightCard.jsx';

function badgeClass(status) {
  return `status-badge status-${String(status || '').toLowerCase().replace(/\s+/g, '')}`;
}

function formatHoldRemaining(holdExpiresAt, nowMs) {
  if (!holdExpiresAt) return '15:00';
  const diffSec = Math.max(0, Math.floor((Date.parse(holdExpiresAt) - nowMs) / 1000));
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function BookingsPage({
  reservations,
  waitlist,
  savedStays,
  loading,
  onRefresh,
  onBookFromWaitlist,
  onBookAgain
}) {
  const { user, loyalty } = useAuth();
  const { addToast } = useToast();
  const { navigate } = useRouter();

  const [busyId, setBusyId] = useState('');
  const [passReservation, setPassReservation] = useState(null);
  const [modifyTarget, setModifyTarget] = useState(null);
  const [newCheckIn, setNewCheckIn] = useState('');
  const [newCheckOut, setNewCheckOut] = useState('');
  const [nowMs, setNowMs] = useState(Date.now());
  const [claimCelebrateKey, setClaimCelebrateKey] = useState(0);

  useEffect(() => {
    const hasPromoted = (waitlist || []).some((w) => w.status === 'promoted' && w.holdExpiresAt);
    if (!hasPromoted) return undefined;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [waitlist]);

  const handleCancelReservation = async (reservationId) => {
    setBusyId(reservationId);
    try {
      const res = await apiRequest(`/api/reservations/${reservationId}/cancel`, { method: 'PATCH' });
      const notifiedCount = res.notifiedWaitlist?.length || 0;
      addToast(
        notifiedCount > 0
          ? `Reservation ${reservationId} cancelled & room released. ${notifiedCount} waitlisted guest(s) notified.`
          : `Reservation ${reservationId} cancelled & room released.`,
        { title: 'Reservation Cancelled' }
      );
      onRefresh();
    } catch (err) {
      addToast(err.message, { type: 'error', title: 'Cancellation Failed' });
    } finally {
      setBusyId('');
    }
  };

  const handleOpenModify = (res) => {
    setModifyTarget(res);
    setNewCheckIn(res.checkInDate);
    setNewCheckOut(res.checkOutDate);
  };

  const handleSaveDates = async (e) => {
    e.preventDefault();
    if (!modifyTarget) return;
    setBusyId(modifyTarget.reservationId);
    try {
      const res = await apiRequest(`/api/reservations/${modifyTarget.reservationId}/dates`, {
        method: 'PATCH',
        body: {
          checkInDate: newCheckIn,
          checkOutDate: newCheckOut,
          guestsCount: modifyTarget.guestsCount
        }
      });
      addToast(
        `Dates updated to ${res.reservation.checkInDate} → ${res.reservation.checkOutDate} (Total ₹${Number(res.reservation.totalAmount).toFixed(2)}).`,
        { title: 'Stay Dates Modified' }
      );
      setModifyTarget(null);
      onRefresh();
    } catch (err) {
      addToast(err.message, { type: 'error', title: 'Date Modification Blocked' });
    } finally {
      setBusyId('');
    }
  };

  const handleDownloadPass = (res) => {
    const passText = [
      '====================================================',
      '        AETHERSTAY CLOUD - DIGITAL STAY PASS        ',
      '====================================================',
      `Reservation ID : ${res.reservationId}`,
      `Status         : ${res.bookingStatus}`,
      `Guest          : ${res.guestName} (${res.guestEmail})`,
      `Property       : ${res.hotelName} (${res.hotelId})`,
      `Room           : ${res.roomId} — ${res.roomType}`,
      `Check-In       : ${res.checkInDate}`,
      `Check-Out      : ${res.checkOutDate}`,
      `Nights         : ${res.nights} (${res.guestsCount} guest(s))`,
      '----------------------------------------------------',
      `Effective Rate : ₹${Number(res.effectivePricePerNight).toFixed(2)} / night`,
      `Room Subtotal  : ₹${Number(res.roomSubtotal).toFixed(2)}`,
      `Taxes & Fees   : ₹${Number(res.taxesAndFees).toFixed(2)}`,
      `Total Amount   : ₹${Number(res.totalAmount).toFixed(2)}`,
      '===================================================='
    ].join('\n');

    const blob = new Blob([passText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${res.reservationId}-digital-pass.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    addToast(`Downloaded pass for ${res.reservationId}.`, { type: 'info' });
  };

  const handleCopySummary = async (res) => {
    try {
      await navigator.clipboard.writeText(buildShareableTripSummary(res));
      addToast('Shareable itinerary copied to clipboard.', { type: 'info' });
    } catch {
    }
  };

  const handleCancelWaitlist = async (waitlistId) => {
    setBusyId(waitlistId);
    try {
      await apiRequest(`/api/waitlist/${waitlistId}`, { method: 'DELETE' });
      addToast(`Waitlist entry ${waitlistId} removed.`, { type: 'info' });
      onRefresh();
    } catch (err) {
      addToast(err.message, { type: 'error' });
    } finally {
      setBusyId('');
    }
  };

  const handleClaimWaitlist = async (waitlistId) => {
    setBusyId(waitlistId);
    try {
      const res = await apiRequest(`/api/waitlist/${waitlistId}/claim`, { method: 'POST' });
      setClaimCelebrateKey((prev) => prev + 1);
      addToast(res.message || 'Promoted waitlist room claimed & confirmed!', {
        title: 'Priority Hold Claimed'
      });
      onRefresh();
    } catch (err) {
      addToast(err.message, { type: 'error', title: 'Claim Failed' });
    } finally {
      setBusyId('');
    }
  };

  const handleRemoveSaved = async (hotelId, roomId) => {
    try {
      await apiRequest(`/api/saved-stays/${hotelId}/${roomId}`, { method: 'DELETE' });
      addToast(`Removed ${roomId} from Saved Stays.`, { type: 'info' });
      onRefresh();
    } catch (err) {
      addToast(err.message, { type: 'error' });
    }
  };

  return (
    <div className="page-transition" style={{ display: 'flex', flexDirection: 'column', gap: '22px', position: 'relative' }}>
      <MagicConfetti triggerKey={claimCelebrateKey} />
      <Breadcrumbs items={[{ label: 'My Stays, Digital Passes & Perks' }]} />

      {loyalty && (
        <div className="card spotlight-card panel-card" style={{ background: 'linear-gradient(125deg, rgba(255,255,255,0.92) 0%, rgba(204,251,241,0.42) 55%, rgba(237,233,254,0.42) 100%)' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <div className="brand-mark">
                <Award size={20} />
              </div>
              <div>
                <div style={{ fontSize: '0.76rem', fontWeight: 700, color: 'var(--accent-teal-hover)', textTransform: 'uppercase' }}>
                  Cloud Member Loyalty Program
                </div>
                <h2 style={{ fontSize: '1.22rem' }}>
                  {loyalty.tier} — <AnimatedNumber value={loyalty.points} /> Points
                </h2>
                <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                  {loyalty.completedStays} completed stays • {loyalty.pendingPoints} pts pending from active bookings
                </p>
              </div>
            </div>

            <div className="chip-group">
              {loyalty.perks.map((perk) => (
                <span key={perk} className="facility-pill" style={{ background: '#ffffff', border: '1px solid var(--accent-teal-border)' }}>
                  {perk}
                </span>
              ))}
            </div>
          </div>
        </div>
      )}

      <div className="card panel-card">
        <div className="panel-title">
          <div>
            <h1 style={{ fontSize: '1.32rem' }}>My Stays & Digital Confirmation Passes</h1>
            <p style={{ fontSize: '0.84rem', color: 'var(--text-muted)', fontWeight: 400 }}>
              Manage stays synced in Supabase PostgreSQL • Account: {user?.email}
            </p>
          </div>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => navigate('/rooms')}>
            <CalendarCheck2 size={15} />
            <span>Book New Room</span>
          </button>
        </div>

        {loading ? (
          <TableSkeletonRows rows={3} cols={5} />
        ) : reservations.length === 0 ? (
          <div className="empty-state" style={{ padding: '36px 16px' }}>
            <CalendarCheck2 size={32} color="#94a3b8" />
            <p>No stays booked yet. Browse rooms in the Room Explorer to create your first reservation.</p>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => navigate('/rooms')}>
              Explore Rooms
            </button>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            {reservations.map((res) => {
              const isConfirmed = res.bookingStatus === 'Confirmed';
              const isCheckedIn = res.bookingStatus === 'CheckedIn';
              const isCheckedOut = res.bookingStatus === 'CheckedOut';
              const isCancelled = res.bookingStatus === 'Cancelled';

              return (
                <TiltSpotlightCard
                  key={res.reservationId}
                  className="card"
                  style={{
                    border: '1px solid var(--border-light)',
                    borderRadius: '18px',
                    padding: '18px 20px',
                    background: 'rgba(255, 255, 255, 0.85)'
                  }}
                >
                  <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: '14px' }}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <span className="room-id-tag">{res.reservationId}</span>
                        <span className={badgeClass(res.bookingStatus)}>{res.bookingStatus}</span>
                        {res.expressCheckIn?.code && !isCancelled && (
                          <span className="match-score-pill">
                            {res.expressCheckIn.code} • {res.expressCheckIn.roomReadiness || 'READY'}
                          </span>
                        )}
                        <span style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
                          {res.hotelName} • Room {res.roomId} ({res.roomType})
                        </span>
                      </div>

                      <div style={{ fontWeight: 700, marginTop: '8px', fontSize: '1rem' }}>
                        {res.checkInDate} → {res.checkOutDate} ({res.nights} night{res.nights > 1 ? 's' : ''} •{' '}
                        {res.guestsCount} guest{res.guestsCount > 1 ? 's' : ''})
                      </div>

                      <div className="timeline-track" aria-label="Stay timeline">
                        {isCancelled ? (
                          <span className="timeline-step cancelled">
                            <XCircle size={13} />
                            <span>Booking Cancelled • Room Released</span>
                          </span>
                        ) : (
                          <>
                            <span className="timeline-step reached">
                              <CheckCircle2 size={13} />
                              <span>Confirmed</span>
                            </span>
                            <span className={`timeline-step ${isCheckedIn || isCheckedOut ? 'reached' : ''}`}>
                              <CheckCircle2 size={13} />
                              <span>Checked In</span>
                            </span>
                            <span className={`timeline-step ${isCheckedOut ? 'reached' : ''}`}>
                              <CheckCircle2 size={13} />
                              <span>Checked Out</span>
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '10px' }}>
                      <div style={{ textAlign: 'right' }}>
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Total Confirmed</div>
                        <div className="mono" style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: '1.2rem' }}>
                          ₹{Number(res.totalAmount).toFixed(2)}
                        </div>
                      </div>

                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                        <button
                          type="button"
                          className="btn btn-sky btn-sm"
                          onClick={() => setPassReservation(res)}
                        >
                          <QrCode size={14} />
                          <span>Digital Pass</span>
                        </button>

                        {(isCheckedOut || isCancelled) && (
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() => onBookAgain(res)}
                          >
                            <RotateCcw size={14} />
                            <span>Book Again</span>
                          </button>
                        )}

                        {isConfirmed && (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => handleOpenModify(res)}
                          >
                            <Edit3 size={14} />
                            <span>Modify Dates</span>
                          </button>
                        )}

                        {(isConfirmed || isCheckedIn) && (
                          <button
                            type="button"
                            className="btn btn-danger-soft btn-sm"
                            disabled={busyId === res.reservationId}
                            onClick={() => handleCancelReservation(res.reservationId)}
                          >
                            <XCircle size={14} />
                            <span>{busyId === res.reservationId ? 'Cancelling...' : 'Cancel'}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </TiltSpotlightCard>
              );
            })}
          </div>
        )}
      </div>

      <div className="console-grid">
        <div className="card panel-card">
          <div className="panel-title">
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Heart size={18} color="#e11d48" />
              <h2 style={{ fontSize: '1.12rem' }}>Saved Shortlist & Price Alerts</h2>
            </div>
            <span className="room-id-tag">{savedStays?.length || 0} Saved</span>
          </div>

          {(!savedStays || savedStays.length === 0) ? (
            <p style={{ color: 'var(--text-muted)', fontSize: '0.86rem' }}>
              Tap the heart icon on any room card to save it here and track price-drop or availability alerts.
            </p>
          ) : (
            <div style={{ display: 'grid', gap: '10px' }}>
              {savedStays.map((entry) => (
                <div
                  key={`${entry.hotelId}-${entry.roomId}`}
                  style={{
                    border: '1px solid var(--border-light)',
                    borderRadius: '12px',
                    padding: '12px 14px',
                    background: entry.lastAlertMessage ? 'var(--bg-emerald-soft)' : 'var(--bg-alabaster)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '10px',
                    flexWrap: 'wrap'
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>
                      {entry.roomTitle} • {entry.hotelId}
                    </div>
                    <div className="mono" style={{ fontSize: '0.79rem', color: 'var(--text-muted)' }}>
                      {entry.hotelCity} ({entry.hotelZone}) • ₹{entry.currentPricePerNight}/night • {entry.roomStatus}
                    </div>
                    {entry.lastAlertMessage && (
                      <div style={{ fontSize: '0.79rem', color: '#047857', fontWeight: 600, marginTop: '4px', display: 'flex', alignItems: 'center', gap: '5px' }}>
                        <Bell size={13} />
                        <span>{entry.lastAlertMessage}</span>
                      </div>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: '6px' }}>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => onBookAgain({ hotelId: entry.hotelId, roomId: entry.roomId, guestsCount: entry.roomCapacity })}
                    >
                      Book
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => handleRemoveSaved(entry.hotelId, entry.roomId)}
                      aria-label="Remove saved stay"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="card panel-card">
          <div className="panel-title">
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <BellRing size={18} color="#0284c7" />
              <h2 style={{ fontSize: '1.12rem' }}>Active Waitlist & Availability Alerts</h2>
            </div>
            <span className="room-id-tag">{waitlist.length} Tracked</span>
          </div>

          {waitlist.length === 0 ? (
            <p style={{ color: 'var(--text-muted)', fontSize: '0.86rem' }}>
              No waitlist entries yet. When rooms are unavailable, click "Join Waitlist" in the Room Explorer.
            </p>
          ) : (
            <div style={{ display: 'grid', gap: '10px' }}>
              {waitlist.map((entry) => {
                const isPromoted = entry.status === 'promoted';
                const holdExpired = entry.holdExpiresAt ? Date.parse(entry.holdExpiresAt) <= nowMs : false;
                return (
                  <div
                    key={entry.waitlistId}
                    className={isPromoted ? 'shimmer-foil spotlight-card' : 'spotlight-card'}
                    style={{
                      border: isPromoted ? '1px solid #5eead4' : '1px solid var(--border-light)',
                      borderRadius: '14px',
                      padding: '13px 15px',
                      background: isPromoted
                        ? 'linear-gradient(125deg, #e6f4f1 0%, #ffffff 100%)'
                        : entry.status === 'Notified'
                          ? 'var(--bg-sky-soft)'
                          : 'var(--bg-alabaster)',
                      display: 'flex',
                      flexWrap: 'wrap',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: '10px'
                    }}
                  >
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <span className="room-id-tag">{entry.waitlistId}</span>
                        <span className={badgeClass(entry.status)}>{entry.status}</span>
                        {isPromoted && !holdExpired && (
                          <span className="match-score-pill tabular-nums">
                            <Sparkles size={11} />
                            <span>Priority Hold Active (15m) • {formatHoldRemaining(entry.holdExpiresAt, nowMs)}</span>
                          </span>
                        )}
                      </div>
                      <div style={{ fontWeight: 600, fontSize: '0.88rem', marginTop: '5px' }}>
                        {entry.hotelId} • {entry.roomId || entry.roomType || 'Any Room'}
                      </div>
                      <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <span className="mono">{entry.checkInDate} → {entry.checkOutDate}</span>
                        {isPromoted && (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: '#0f766e', fontWeight: 600 }}>
                            <Mail size={12} />
                            <span>Alert Email Dispatched</span>
                          </span>
                        )}
                      </div>
                    </div>

                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                      {(isPromoted || entry.status === 'Notified') && !holdExpired && (
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={busyId === entry.waitlistId}
                          onClick={() => handleClaimWaitlist(entry.waitlistId)}
                        >
                          <Clock size={13} />
                          <span>{busyId === entry.waitlistId ? 'Claiming...' : 'Claim Promoted Room'}</span>
                        </button>
                      )}
                      {entry.status === 'Notified' && (
                        <button
                          type="button"
                          className="btn btn-sky btn-sm"
                          onClick={() => onBookFromWaitlist(entry)}
                        >
                          Browse Room
                        </button>
                      )}
                      {(entry.status === 'Waiting' || entry.status === 'Notified' || isPromoted) && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={busyId === entry.waitlistId}
                          onClick={() => handleCancelWaitlist(entry.waitlistId)}
                          aria-label="Cancel waitlist"
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <ExpressPassModal
        reservation={passReservation}
        onClose={() => setPassReservation(null)}
        onUpdated={onRefresh}
        onDownloadPass={handleDownloadPass}
      />

      {modifyTarget && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="mod-dates-title">
          <div className="modal-panel" style={{ maxWidth: '460px' }}>
            <div className="modal-header">
              <div>
                <h2 id="mod-dates-title" style={{ fontSize: '1.18rem' }}>Modify Stay Dates</h2>
                <p style={{ fontSize: '0.83rem', color: 'var(--text-muted)' }}>
                  {modifyTarget.reservationId} • {modifyTarget.hotelId} {modifyTarget.roomId}
                </p>
              </div>
              <button type="button" className="icon-btn" onClick={() => setModifyTarget(null)} aria-label="Close">
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleSaveDates} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div className="field">
                <label htmlFor="mod-checkin">New Check-In Date</label>
                <input
                  id="mod-checkin"
                  className="input"
                  type="date"
                  value={newCheckIn}
                  onChange={(e) => setNewCheckIn(e.target.value)}
                  required
                />
              </div>

              <div className="field">
                <label htmlFor="mod-checkout">New Check-Out Date</label>
                <input
                  id="mod-checkout"
                  className="input"
                  type="date"
                  min={newCheckIn || undefined}
                  value={newCheckOut}
                  onChange={(e) => setNewCheckOut(e.target.value)}
                  required
                />
              </div>

              <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <Calendar size={14} color="#0d9488" />
                <span>Overlap lock and dynamic nightly rate recalculate atomically on save.</span>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setModifyTarget(null)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={busyId === modifyTarget.reservationId}>
                  {busyId === modifyTarget.reservationId ? 'Updating...' : 'Confirm Date Change'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
