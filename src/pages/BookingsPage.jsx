import { useState } from 'react';
import {
  Award,
  Bell,
  BellRing,
  Calendar,
  CalendarCheck2,
  CalendarPlus,
  CheckCircle2,
  Download,
  Edit3,
  Heart,
  Printer,
  QrCode,
  RotateCcw,
  Share2,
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
import { buildShareableTripSummary, downloadCalendarIcs } from '../utils/tripExport.js';

function badgeClass(status) {
  return `status-badge status-${String(status || '').toLowerCase().replace(/\s+/g, '')}`;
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
        `Dates updated to ${res.reservation.checkInDate} → ${res.reservation.checkOutDate} (Total $${Number(res.reservation.totalAmount).toFixed(2)}).`,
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
      `Effective Rate : $${Number(res.effectivePricePerNight).toFixed(2)} / night`,
      `Room Subtotal  : $${Number(res.roomSubtotal).toFixed(2)}`,
      `Taxes & Fees   : $${Number(res.taxesAndFees).toFixed(2)}`,
      `Total Amount   : $${Number(res.totalAmount).toFixed(2)}`,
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
    <div className="page-transition" style={{ display: 'flex', flexDirection: 'column', gap: '22px' }}>
      <Breadcrumbs items={[{ label: 'My Stays, Digital Passes & Perks' }]} />

      {loyalty && (
        <div className="card panel-card" style={{ background: 'linear-gradient(125deg, #ffffff 0%, #f0fdfa 60%, #f0f9ff 100%)' }}>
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
                <div
                  key={res.reservationId}
                  style={{
                    border: '1px solid var(--border-light)',
                    borderRadius: '16px',
                    padding: '18px 20px',
                    background: 'var(--bg-alabaster)'
                  }}
                >
                  <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: '14px' }}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <span className="room-id-tag">{res.reservationId}</span>
                        <span className={badgeClass(res.bookingStatus)}>{res.bookingStatus}</span>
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
                        <div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: '1.2rem' }}>
                          ${Number(res.totalAmount).toFixed(2)}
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
                </div>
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
                    <div style={{ fontSize: '0.79rem', color: 'var(--text-muted)' }}>
                      {entry.hotelCity} ({entry.hotelZone}) • ${entry.currentPricePerNight}/night • {entry.roomStatus}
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
              {waitlist.map((entry) => (
                <div
                  key={entry.waitlistId}
                  style={{
                    border: '1px solid var(--border-light)',
                    borderRadius: '12px',
                    padding: '12px 14px',
                    background: entry.status === 'Notified' ? 'var(--bg-sky-soft)' : 'var(--bg-alabaster)',
                    display: 'flex',
                    flexWrap: 'wrap',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '10px'
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span className="room-id-tag">{entry.waitlistId}</span>
                      <span className={badgeClass(entry.status)}>{entry.status}</span>
                    </div>
                    <div style={{ fontWeight: 600, fontSize: '0.88rem', marginTop: '4px' }}>
                      {entry.hotelId} • {entry.roomId || entry.roomType || 'Any Room'}
                    </div>
                    <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                      {entry.checkInDate} → {entry.checkOutDate}
                    </div>
                  </div>

                  <div style={{ display: 'flex', gap: '8px' }}>
                    {entry.status === 'Notified' && (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => onBookFromWaitlist(entry)}
                      >
                        Book Now
                      </button>
                    )}
                    {(entry.status === 'Waiting' || entry.status === 'Notified') && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={busyId === entry.waitlistId}
                        onClick={() => handleCancelWaitlist(entry.waitlistId)}
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {passReservation && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="pass-modal-title">
          <div className="modal-panel">
            <div className="modal-header">
              <div>
                <h2 id="pass-modal-title" style={{ fontSize: '1.22rem' }}>Digital Stay Confirmation Pass</h2>
                <p style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
                  Present at check-in, export to calendar, or share your itinerary.
                </p>
              </div>
              <button type="button" className="icon-btn" onClick={() => setPassReservation(null)} aria-label="Close">
                <X size={16} />
              </button>
            </div>

            <div className="digital-pass-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
                <div>
                  <div style={{ fontSize: '0.73rem', fontWeight: 700, color: 'var(--accent-teal-hover)' }}>AETHERSTAY CLOUD PASS</div>
                  <div style={{ fontFamily: 'var(--font-display)', fontSize: '1.2rem', fontWeight: 800 }}>
                    {passReservation.reservationId}
                  </div>
                </div>
                <div style={{ padding: '10px', background: '#ffffff', borderRadius: '12px', border: '1px solid var(--border-light)' }}>
                  <QrCode size={42} color="#0d9488" />
                </div>
              </div>

              <div className="breakdown-card" style={{ background: '#ffffff' }}>
                <div className="breakdown-row">
                  <span>Guest</span>
                  <strong>{passReservation.guestName}</strong>
                </div>
                <div className="breakdown-row">
                  <span>Property & Room</span>
                  <strong>{passReservation.hotelName} • {passReservation.roomId} ({passReservation.roomType})</strong>
                </div>
                <div className="breakdown-row">
                  <span>Check-In / Check-Out</span>
                  <strong>{passReservation.checkInDate} → {passReservation.checkOutDate}</strong>
                </div>
                <div className="breakdown-row">
                  <span>Rate ({passReservation.nights} nights × ${Number(passReservation.effectivePricePerNight).toFixed(2)})</span>
                  <span>${Number(passReservation.roomSubtotal).toFixed(2)}</span>
                </div>
                <div className="breakdown-row">
                  <span>Taxes & Service Fee</span>
                  <span>${Number(passReservation.taxesAndFees).toFixed(2)}</span>
                </div>
                <div className="breakdown-total">
                  <span>Total Amount</span>
                  <span style={{ color: 'var(--accent-teal-hover)' }}>${Number(passReservation.totalAmount).toFixed(2)}</span>
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: '8px', marginTop: '16px' }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => handleCopySummary(passReservation)}
              >
                <Share2 size={14} />
                <span>Share</span>
              </button>
              <button
                type="button"
                className="btn btn-sky btn-sm"
                onClick={() => {
                  downloadCalendarIcs(passReservation);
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
              <button type="button" className="btn btn-primary btn-sm" onClick={() => handleDownloadPass(passReservation)}>
                <Download size={14} />
                <span>Download Pass</span>
              </button>
            </div>
          </div>
        </div>
      )}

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
