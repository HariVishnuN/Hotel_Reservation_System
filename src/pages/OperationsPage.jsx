import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BedDouble,
  BellRing,
  Building2,
  CheckCircle2,
  Edit3,
  Eye,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  Trash2,
  Wrench,
  X
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { useRouter } from '../router/RouterContext.jsx';
import { apiRequest } from '../services/apiClient.js';
import { getHotelImage } from '../data/media.js';
import {
  HOUSEKEEPING_DISPLAY_OPTIONS,
  displayHousekeepingStatus
} from '../utils/formatting.js';
import { Breadcrumbs } from '../components/Breadcrumbs.jsx';
import { SmartImage } from '../components/SmartImage.jsx';
import { TableSkeletonRows } from '../components/Skeletons.jsx';
import { StaffRoomModal } from '../components/StaffRoomModal.jsx';
import { CreateHotelModal } from '../components/CreateHotelModal.jsx';
import { ConfirmDialog } from '../components/ConfirmDialog.jsx';

const MATRIX_STATUSES = ['Available', 'Occupied', 'Maintenance'];

function badgeClass(status) {
  return `status-badge status-${String(status || '').toLowerCase().replace(/\s+/g, '')}`;
}

export function OperationsPage({ hotels, onDataMutated }) {
  const { isAdmin, isStaffOrAdmin } = useAuth();
  const { addToast } = useToast();
  const { searchParams, navigate } = useRouter();

  const urlTab = searchParams.get('tab') === 'frontdesk' ? 'frontdesk' : 'properties';
  const [subTab, setSubTab] = useState(urlTab);
  const [hotelScope, setHotelScope] = useState('ALL');
  const [resSearch, setResSearch] = useState('');
  const [resStatusFilter, setResStatusFilter] = useState('ALL');
  const [resDateFilter, setResDateFilter] = useState('');
  const [hkFilter, setHkFilter] = useState('ALL');
  const [loading, setLoading] = useState(true);
  const [rooms, setRooms] = useState([]);
  const [reservations, setReservations] = useState([]);
  const [waitlist, setWaitlist] = useState([]);

  const [hotelModalState, setHotelModalState] = useState({ open: false, mode: 'create', hotel: null });
  const [roomModalState, setRoomModalState] = useState({ open: false, mode: 'create', room: null });
  const [detailReservation, setDetailReservation] = useState(null);
  const [confirmState, setConfirmState] = useState(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  useEffect(() => {
    setSubTab(urlTab);
  }, [urlTab]);

  const loadOperationsData = useCallback(async () => {
    if (!isStaffOrAdmin) return;
    setLoading(true);
    try {
      const qs = hotelScope !== 'ALL' ? `?hotelId=${encodeURIComponent(hotelScope)}` : '';
      const roomParams = new URLSearchParams();
      if (hotelScope !== 'ALL') roomParams.set('hotelId', hotelScope);
      if (isAdmin) roomParams.set('scope', 'mine');
      const roomQs = roomParams.toString() ? `?${roomParams.toString()}` : '';
      const [roomsRes, resRes, wlRes] = await Promise.all([
        apiRequest(`/api/rooms${roomQs}`),
        apiRequest(`/api/reservations${qs}`),
        apiRequest(`/api/waitlist${qs}`)
      ]);
      setRooms(roomsRes.rooms || []);
      setReservations(resRes.reservations || []);
      setWaitlist(wlRes.waitlist || []);
    } catch (err) {
      addToast(err.message, { type: 'error', title: 'Operations Load Failed' });
    } finally {
      setLoading(false);
    }
  }, [hotelScope, isStaffOrAdmin, isAdmin, addToast]);

  useEffect(() => {
    loadOperationsData();
  }, [loadOperationsData]);

  const filteredReservations = useMemo(() => {
    return (reservations || []).filter((res) => {
      if (resStatusFilter !== 'ALL' && res.bookingStatus !== resStatusFilter) return false;
      if (resDateFilter && res.checkInDate !== resDateFilter && res.checkOutDate !== resDateFilter) return false;
      if (resSearch.trim()) {
        const needle = resSearch.trim().toLowerCase();
        const hay = `${res.reservationId} ${res.guestName} ${res.roomId} ${res.hotelId} ${res.roomType}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [reservations, resStatusFilter, resDateFilter, resSearch]);

  const filteredMaintenanceRooms = useMemo(() => {
    if (hkFilter === 'ALL') return rooms;
    return rooms.filter((r) => displayHousekeepingStatus(r.housekeepingStatus) === hkFilter);
  }, [rooms, hkFilter]);

  if (!isStaffOrAdmin) {
    return (
      <div className="page-transition">
        <Breadcrumbs items={[{ label: 'Hotel Partner Console' }]} />
        <div className="card empty-state" style={{ padding: '56px 24px' }}>
          <ShieldAlert size={38} color="#e11d48" />
          <h2>Hotel Partner Role Required</h2>
          <p>Your account role does not permit partner property management.</p>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => navigate('/dashboard')}>
            Return to Explore
          </button>
        </div>
      </div>
    );
  }

  const handleTabSwitch = (nextTab) => {
    setSubTab(nextTab);
    navigate(`/operations?tab=${nextTab}`, { replace: true });
  };

  const handleQuickRoomUpdate = async (hotelId, roomId, patch) => {
    try {
      await apiRequest(`/api/rooms/${encodeURIComponent(roomId)}?hotelId=${encodeURIComponent(hotelId)}`, {
        method: 'PATCH',
        body: patch
      });
      addToast(`Updated ${hotelId} • ${roomId}.`, { title: 'Inventory Updated' });
      loadOperationsData();
      onDataMutated();
    } catch (err) {
      addToast(err.message, { type: 'error', title: 'Update Failed' });
    }
  };

  const handleSaveRoomModal = async ({ mode, hotelId, roomId, payload }) => {
    try {
      if (mode === 'create') {
        await apiRequest('/api/rooms', { method: 'POST', body: payload });
        addToast(`Room ${hotelId} • ${roomId} created cleanly.`, { title: 'Room Added' });
      } else {
        const { hotelId: _h, roomId: _r, ...updates } = payload;
        await apiRequest(`/api/rooms/${encodeURIComponent(roomId)}?hotelId=${encodeURIComponent(hotelId)}`, {
          method: 'PATCH',
          body: updates
        });
        addToast(`Room ${hotelId} • ${roomId} updated.`, { title: 'Room Updated' });
      }
      loadOperationsData();
      onDataMutated();
    } catch (err) {
      addToast(err.message, { type: 'error', title: 'Room Save Failed' });
      throw err;
    }
  };

  const handleReservationAction = async (reservationId, action) => {
    try {
      const endpoint = action === 'verify-express-pass'
        ? `/api/reservations/${reservationId}/verify-express-pass`
        : `/api/reservations/${reservationId}/${action}`;
      const res = await apiRequest(endpoint, { method: 'PATCH' });
      const notified = res.notifiedWaitlist?.length || 0;
      addToast(
        res.idempotent
          ? res.message
          : notified > 0
            ? `${reservationId} completed. ${notified} waitlisted guest auto-promoted!`
            : res.message || `Updated reservation ${reservationId}.`,
        { title: 'Front Desk Synced' }
      );
      setDetailReservation(null);
      loadOperationsData();
      onDataMutated();
    } catch (err) {
      addToast(err.message, { type: 'error', title: 'Action Failed' });
    }
  };

  const executeConfirmAction = async () => {
    if (!confirmState) return;
    setConfirmBusy(true);
    try {
      if (confirmState.type === 'deleteHotel') {
        await apiRequest(`/api/hotels/${confirmState.hotel.hotelId}`, { method: 'DELETE' });
        addToast(`Deleted property ${confirmState.hotel.name}.`, { title: 'Property Deleted' });
        if (hotelScope === confirmState.hotel.hotelId) setHotelScope('ALL');
      } else if (confirmState.type === 'toggleDraft') {
        const nextStatus = confirmState.hotel.publishedStatus === 'draft' ? 'published' : 'draft';
        await apiRequest(`/api/hotels/${confirmState.hotel.hotelId}`, {
          method: 'PATCH',
          body: { publishedStatus: nextStatus }
        });
        addToast(`Set ${confirmState.hotel.name} visibility to ${nextStatus}.`, { title: 'Visibility Updated' });
      } else if (confirmState.type === 'deleteRoom') {
        await apiRequest(
          `/api/rooms/${encodeURIComponent(confirmState.room.roomId)}?hotelId=${encodeURIComponent(confirmState.room.hotelId)}`,
          { method: 'DELETE' }
        );
        addToast(`Deleted room ${confirmState.room.roomId}.`, { title: 'Room Deleted' });
      } else if (confirmState.type === 'reservationAction') {
        await handleReservationAction(confirmState.reservation.reservationId, confirmState.action);
      }
      setConfirmState(null);
      loadOperationsData();
      onDataMutated();
    } catch (err) {
      addToast(err.message, { type: 'error', title: 'Action Blocked' });
    } finally {
      setConfirmBusy(false);
    }
  };

  return (
    <div className="page-transition" style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <Breadcrumbs items={[{ label: 'Hotel Partner Portal' }]} />

      <div
        className="card panel-card"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '14px',
          background: 'linear-gradient(120deg, #ffffff 0%, #ccfbf1 58%, #e0f2fe 100%)'
        }}
      >
        <div>
          <h1 style={{ fontSize: '1.38rem' }}>Hotel Partner Console</h1>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>
            {hotels.length === 0
              ? 'Zero properties registered yet — create your first property to enable room inventory and reservations.'
              : `Strictly scoped to your ${hotels.length} owned property hub(s), suites, maintenance queue, and reservations.`}
          </p>
        </div>

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={loadOperationsData}>
            <RefreshCw size={14} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            className="btn btn-sky btn-sm"
            onClick={() => setHotelModalState({ open: true, mode: 'create', hotel: null })}
          >
            <Building2 size={15} />
            <span>Create Property</span>
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={hotels.length === 0}
            title={hotels.length === 0 ? 'Create at least one property first' : 'Add room to an owned property'}
            onClick={() => setRoomModalState({ open: true, mode: 'create', room: null })}
          >
            <Plus size={15} />
            <span>Add Room</span>
          </button>
        </div>
      </div>

      {hotels.length > 0 && (
        <div className="chip-group" aria-label="Owned property switcher">
          <button
            type="button"
            className={`filter-chip ${hotelScope === 'ALL' ? 'selected' : ''}`}
            onClick={() => setHotelScope('ALL')}
          >
            All Owned Hotels ({hotels.length})
          </button>
          {hotels.map((h) => (
            <button
              key={h.hotelId}
              type="button"
              className={`filter-chip ${hotelScope === h.hotelId ? 'selected' : ''}`}
              onClick={() => setHotelScope(h.hotelId)}
            >
              {h.name} ({h.city})
            </button>
          ))}
        </div>
      )}

      {hotels.length === 0 && !loading ? (
        <div
          className="card empty-state glass-panel"
          style={{
            padding: '54px 24px',
            background: 'linear-gradient(135deg, rgba(255,255,255,0.94), rgba(204,251,241,0.36) 55%, rgba(224,242,254,0.36))'
          }}
        >
          <Building2 size={44} color="#0f766e" />
          <h2>Create Your First Hotel</h2>
          <p style={{ maxWidth: '520px', fontSize: '0.9rem' }}>
            Every room, booking, maintenance checklist, yield rule, and guest radar metric belongs to an owned property. Register your first hotel to start accepting reservations.
          </p>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setHotelModalState({ open: true, mode: 'create', hotel: null })}
          >
            <Plus size={16} />
            <span>Create Your First Hotel</span>
          </button>
        </div>
      ) : (
        <>
          <div className="subtabs" role="tablist" aria-label="Partner operations views">
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'properties'}
              className={`subtab ${subTab === 'properties' ? 'active' : ''}`}
              onClick={() => handleTabSwitch('properties')}
            >
              <Building2 size={16} />
              <span>My Properties & Rooms ({hotels.length} / {rooms.length})</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'frontdesk'}
              className={`subtab ${subTab === 'frontdesk' ? 'active' : ''}`}
              onClick={() => handleTabSwitch('frontdesk')}
            >
              <Wrench size={16} />
              <span>Front Desk & Maintenance ({reservations.length})</span>
            </button>
          </div>

          {loading ? (
            <div className="card panel-card">
              <TableSkeletonRows rows={5} cols={6} />
            </div>
          ) : subTab === 'properties' ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
              <div className="property-hub-grid">
                {hotels
                  .filter((h) => hotelScope === 'ALL' || h.hotelId === hotelScope)
                  .map((hotel) => (
                    <div key={hotel.hotelId} className="card glass-panel property-hub-card">
                      <div className="property-hub-media aspect-16-10">
                        <SmartImage
                          src={hotel.heroImageUrl || getHotelImage(hotel.hotelId)}
                          alt={hotel.name}
                          fallbackTitle={hotel.name}
                        />
                        <div className="media-overlay-badge">
                          <span className="room-id-tag">{hotel.hotelId}</span>
                          <span className={`status-badge ${hotel.publishedStatus === 'draft' ? 'status-reserved' : 'status-available'}`}>
                            {hotel.publishedStatus === 'draft' ? 'Draft' : 'Published'}
                          </span>
                        </div>
                      </div>
                      <div style={{ padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: '8px', flex: 1 }}>
                        <h3 style={{ fontSize: '1.04rem' }}>{hotel.name}</h3>
                        <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                          {hotel.city} • {hotel.zone} • Check-in {hotel.checkInTime || '14:00'} / Check-out {hotel.checkOutTime || '11:00'}
                        </div>
                        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: 'auto', paddingTop: '8px' }}>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => setHotelModalState({ open: true, mode: 'edit', hotel })}
                          >
                            <Edit3 size={13} />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            className="btn btn-sky btn-sm"
                            onClick={() => setConfirmState({ type: 'toggleDraft', hotel })}
                          >
                            <span>{hotel.publishedStatus === 'draft' ? 'Publish' : 'Move to Draft'}</span>
                          </button>
                          <button
                            type="button"
                            className="btn btn-danger-soft btn-sm"
                            aria-label={`Delete ${hotel.name}`}
                            onClick={() => setConfirmState({ type: 'deleteHotel', hotel })}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
              </div>

              <div className="card panel-card">
                <div className="panel-title">
                  <div>
                    <h2 style={{ fontSize: '1.12rem' }}>Owned Room Inventory & Availability Matrix</h2>
                    <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', fontWeight: 400 }}>
                      Rooms marked Maintenance are hidden from guest searches and blocked from check-ins.
                    </p>
                  </div>
                </div>

                {rooms.length === 0 ? (
                  <div className="empty-state" style={{ padding: '28px' }}>
                    <BedDouble size={30} color="#94a3b8" />
                    <p>No rooms added yet for the selected property.</p>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => setRoomModalState({ open: true, mode: 'create', room: null })}
                    >
                      Add First Room
                    </button>
                  </div>
                ) : (
                  <div className="table-scroll">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Hotel & Room</th>
                          <th>Capacity & Type</th>
                          <th>Rate / Night</th>
                          <th>Room Status</th>
                          <th>Housekeeping</th>
                          <th>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rooms.map((room) => {
                          const hk = displayHousekeepingStatus(room.housekeepingStatus);
                          return (
                            <tr key={`${room.hotelId}-${room.roomId}`}>
                              <td>
                                <div style={{ fontWeight: 700 }}>{room.hotelId} • {room.roomId}</div>
                                <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                                  {room.title} {room.maintenanceNote ? `• Note: ${room.maintenanceNote}` : ''}
                                </div>
                              </td>
                              <td>
                                {room.roomType} ({room.roomCapacity} guests)
                              </td>
                              <td className="mono tabular-nums">
                                <strong>₹{room.pricesPerNight ?? room.pricePerNight}</strong>
                                <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                                  Eff: ₹{room.effectivePricePerNight}
                                </div>
                              </td>
                              <td>
                                <div className="status-pill-btn-group">
                                  {MATRIX_STATUSES.map((st) => (
                                    <button
                                      key={st}
                                      type="button"
                                      className={`status-pill-btn ${room.roomStatus === st ? 'active' : ''}`}
                                      onClick={() =>
                                        room.roomStatus !== st &&
                                        handleQuickRoomUpdate(room.hotelId, room.roomId, { roomStatus: st })
                                      }
                                    >
                                      {st}
                                    </button>
                                  ))}
                                </div>
                              </td>
                              <td>
                                <div className="status-pill-btn-group">
                                  {HOUSEKEEPING_DISPLAY_OPTIONS.map((opt) => (
                                    <button
                                      key={opt}
                                      type="button"
                                      className={`status-pill-btn ${hk === opt ? 'active' : ''}`}
                                      onClick={() =>
                                        hk !== opt &&
                                        handleQuickRoomUpdate(room.hotelId, room.roomId, { housekeepingStatus: opt })
                                      }
                                    >
                                      {opt}
                                    </button>
                                  ))}
                                </div>
                              </td>
                              <td>
                                <div style={{ display: 'flex', gap: '6px' }}>
                                  <button
                                    type="button"
                                    className="btn btn-secondary btn-sm"
                                    aria-label={`Edit ${room.roomId}`}
                                    onClick={() => setRoomModalState({ open: true, mode: 'edit', room })}
                                  >
                                    <Edit3 size={13} />
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-danger-soft btn-sm"
                                    aria-label={`Delete ${room.roomId}`}
                                    onClick={() => setConfirmState({ type: 'deleteRoom', room })}
                                  >
                                    <Trash2 size={13} />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
              <div className="card panel-card">
                <div className="panel-title">
                  <div>
                    <h2 style={{ fontSize: '1.12rem' }}>Reservations & Express Check-In Desk</h2>
                    <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', fontWeight: 400 }}>
                      Search, filter, inspect details, verify Express Passes, complete check-outs, or cancel with automatic waitlist promotion.
                    </p>
                  </div>
                </div>

                <div className="filter-grid" style={{ marginBottom: '16px' }}>
                  <div className="field">
                    <label htmlFor="fd-search">Search ID, Guest or Room</label>
                    <div className="input-with-icon">
                      <input
                        id="fd-search"
                        className="input"
                        type="text"
                        placeholder="RES-..., guest name, RM-..."
                        value={resSearch}
                        onChange={(e) => setResSearch(e.target.value)}
                      />
                      <Search size={14} style={{ position: 'absolute', right: '10px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
                    </div>
                  </div>
                  <div className="field">
                    <label htmlFor="fd-status">Booking Status</label>
                    <select id="fd-status" className="select" value={resStatusFilter} onChange={(e) => setResStatusFilter(e.target.value)}>
                      <option value="ALL">All Statuses</option>
                      <option value="Confirmed">Confirmed</option>
                      <option value="CheckedIn">Checked-In</option>
                      <option value="CheckedOut">Completed</option>
                      <option value="Cancelled">Cancelled</option>
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="fd-date">Check-In / Out Date</label>
                    <input
                      id="fd-date"
                      className="input"
                      type="date"
                      value={resDateFilter}
                      onChange={(e) => setResDateFilter(e.target.value)}
                    />
                  </div>
                </div>

                <div className="table-scroll">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Reservation</th>
                        <th>Guest</th>
                        <th>Property & Room</th>
                        <th>Stay Window</th>
                        <th>Total</th>
                        <th>Status</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredReservations.map((res) => (
                        <tr key={res.reservationId}>
                          <td className="mono">{res.reservationId}</td>
                          <td>
                            <strong>{res.guestName}</strong>
                            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{res.guestEmail}</div>
                          </td>
                          <td>{res.hotelId} • {res.roomId}</td>
                          <td className="mono">{res.checkInDate} → {res.checkOutDate}</td>
                          <td className="mono tabular-nums">₹{Number(res.totalAmount).toFixed(2)}</td>
                          <td><span className={badgeClass(res.bookingStatus)}>{res.bookingStatus === 'CheckedOut' ? 'Completed' : res.bookingStatus}</span></td>
                          <td>
                            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                onClick={() => setDetailReservation(res)}
                              >
                                <Eye size={13} />
                                <span>Details</span>
                              </button>
                              {res.bookingStatus === 'Confirmed' && (
                                <button
                                  type="button"
                                  className="btn btn-primary btn-sm"
                                  onClick={() => handleReservationAction(res.reservationId, 'verify-express-pass')}
                                >
                                  Verify Express Check-In
                                </button>
                              )}
                              {res.bookingStatus === 'CheckedIn' && (
                                <button
                                  type="button"
                                  className="btn btn-sky btn-sm"
                                  onClick={() => setConfirmState({ type: 'reservationAction', reservation: res, action: 'check-out' })}
                                >
                                  Complete Check-Out
                                </button>
                              )}
                              {(res.bookingStatus === 'Confirmed' || res.bookingStatus === 'CheckedIn') && (
                                <button
                                  type="button"
                                  className="btn btn-danger-soft btn-sm"
                                  onClick={() => setConfirmState({ type: 'reservationAction', reservation: res, action: 'cancel' })}
                                >
                                  Cancel & Promote
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="console-grid">
                <div className="card panel-card">
                  <div className="panel-title">
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <Sparkles size={16} color="#0f766e" />
                      <span>Room Maintenance & Housekeeping Matrix</span>
                    </div>
                    <select className="select" style={{ width: 'auto', padding: '5px 10px' }} value={hkFilter} onChange={(e) => setHkFilter(e.target.value)}>
                      <option value="ALL">All Housekeeping</option>
                      {HOUSEKEEPING_DISPLAY_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>{opt}</option>
                      ))}
                    </select>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    {filteredMaintenanceRooms.map((room) => {
                      const hk = displayHousekeepingStatus(room.housekeepingStatus);
                      return (
                        <div key={`${room.hotelId}-${room.roomId}`} style={{ border: '1px solid var(--border-light)', borderRadius: '12px', padding: '10px 12px' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                            <strong>{room.hotelId} • {room.roomId} ({room.roomType})</strong>
                            <span className={badgeClass(room.roomStatus)}>{room.roomStatus}</span>
                          </div>
                          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '8px' }}>
                            {HOUSEKEEPING_DISPLAY_OPTIONS.map((opt) => (
                              <button
                                key={opt}
                                type="button"
                                className={`status-pill-btn ${hk === opt ? 'active' : ''}`}
                                onClick={() => hk !== opt && handleQuickRoomUpdate(room.hotelId, room.roomId, { housekeepingStatus: opt })}
                              >
                                {opt}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="card panel-card">
                  <div className="panel-title">
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <BellRing size={16} color="#0284c7" />
                      <span>Property Waitlist Queue ({waitlist.length})</span>
                    </div>
                  </div>
                  {waitlist.length === 0 ? (
                    <p style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>No waitlisted guests for your owned properties.</p>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                      {waitlist.slice(0, 10).map((w) => (
                        <div key={w.waitlistId} style={{ border: '1px solid var(--border-light)', borderRadius: '12px', padding: '10px 12px', display: 'flex', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                          <div>
                            <strong style={{ fontSize: '0.86rem' }}>{w.hotelId} • {w.roomId || w.roomType}</strong>
                            <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>{w.guestName} · {w.checkInDate} → {w.checkOutDate}</div>
                          </div>
                          <span className={badgeClass(w.status)}>{w.status}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {detailReservation && (
        <div className="drawer-backdrop" role="dialog" aria-modal="true" aria-label="Reservation details drawer">
          <div className="drawer-panel">
            <div className="modal-header">
              <div>
                <span className="room-id-tag">{detailReservation.reservationId}</span>
                <h2 style={{ fontSize: '1.2rem', marginTop: '6px' }}>{detailReservation.guestName}</h2>
                <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                  {detailReservation.hotelName} • {detailReservation.roomId} ({detailReservation.roomType})
                </p>
              </div>
              <button type="button" className="icon-pill-btn" onClick={() => setDetailReservation(null)} aria-label="Close drawer">
                <X size={16} />
              </button>
            </div>

            <div className="breakdown-card" style={{ marginTop: '14px' }}>
              <div className="breakdown-row"><span>Status</span><strong>{detailReservation.bookingStatus}</strong></div>
              <div className="breakdown-row"><span>Dates</span><strong className="mono">{detailReservation.checkInDate} → {detailReservation.checkOutDate}</strong></div>
              <div className="breakdown-row"><span>Express Pass Code</span><strong className="mono">{detailReservation.expressCheckIn?.code} ({detailReservation.expressCheckIn?.passStatus || 'Valid'})</strong></div>
              <div className="breakdown-row"><span>Arrival Window</span><strong>{detailReservation.expressCheckIn?.arrivalWindow}</strong></div>
              <div className="breakdown-total"><span>Total (incl. 12% GST)</span><span className="mono tabular-nums">₹{Number(detailReservation.totalAmount).toFixed(2)}</span></div>
            </div>

            {detailReservation.specialRequests && (
              <div style={{ marginTop: '12px', padding: '10px 12px', borderRadius: '10px', background: 'var(--bg-sky-soft)', fontSize: '0.82rem' }}>
                <strong>Guest Notes:</strong> {detailReservation.specialRequests}
              </div>
            )}

            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '18px' }}>
              {detailReservation.bookingStatus === 'Confirmed' && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => handleReservationAction(detailReservation.reservationId, 'verify-express-pass')}
                >
                  <CheckCircle2 size={14} />
                  <span>Verify Express Check-In</span>
                </button>
              )}
              {detailReservation.bookingStatus === 'CheckedIn' && (
                <button
                  type="button"
                  className="btn btn-sky btn-sm"
                  onClick={() => setConfirmState({ type: 'reservationAction', reservation: detailReservation, action: 'check-out' })}
                >
                  <span>Complete Check-Out</span>
                </button>
              )}
              {(detailReservation.bookingStatus === 'Confirmed' || detailReservation.bookingStatus === 'CheckedIn') && (
                <button
                  type="button"
                  className="btn btn-danger-soft btn-sm"
                  onClick={() => setConfirmState({ type: 'reservationAction', reservation: detailReservation, action: 'cancel' })}
                >
                  <span>Cancel & Auto-Promote Waitlist</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        isOpen={Boolean(confirmState)}
        title={
          confirmState?.type === 'deleteHotel'
            ? 'Delete Owned Property?'
            : confirmState?.type === 'deleteRoom'
              ? 'Delete Room?'
              : confirmState?.type === 'toggleDraft'
                ? 'Change Property Visibility?'
                : confirmState?.action === 'cancel'
                  ? 'Cancel Reservation & Promote Waitlist?'
                  : 'Complete Guest Check-Out?'
        }
        message={
          confirmState?.type === 'deleteHotel'
            ? `Deleting ${confirmState.hotel.name} removes it permanently along with its rooms (blocked if active bookings exist).`
            : confirmState?.type === 'deleteRoom'
              ? `Remove room ${confirmState.room.roomId} from ${confirmState.room.hotelId}?`
              : confirmState?.type === 'toggleDraft'
                ? `Switch ${confirmState.hotel.name} to ${confirmState.hotel.publishedStatus === 'draft' ? 'Published (visible to guests)' : 'Draft (hidden from guests)'}?`
                : confirmState?.action === 'cancel'
                  ? `Cancel ${confirmState.reservation.reservationId} and auto-promote the next eligible guest on waitlist?`
                  : `Check out ${confirmState?.reservation?.reservationId} and mark room Needs Cleaning?`
        }
        variant={confirmState?.type === 'toggleDraft' || confirmState?.action === 'check-out' ? 'primary' : 'danger'}
        busy={confirmBusy}
        onConfirm={executeConfirmAction}
        onCancel={() => setConfirmState(null)}
      />

      <CreateHotelModal
        isOpen={hotelModalState.open}
        mode={hotelModalState.mode}
        initialHotel={hotelModalState.hotel}
        onClose={() => setHotelModalState({ open: false, mode: 'create', hotel: null })}
        onSaved={(savedHotel) => {
          setHotelScope(savedHotel.hotelId);
          loadOperationsData();
          onDataMutated();
        }}
      />

      <StaffRoomModal
        isOpen={roomModalState.open}
        mode={roomModalState.mode}
        initialRoom={roomModalState.room}
        hotels={hotels}
        onClose={() => setRoomModalState({ open: false, mode: 'create', room: null })}
        onSave={handleSaveRoomModal}
      />
    </div>
  );
}
