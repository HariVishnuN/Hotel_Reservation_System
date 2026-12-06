import { useCallback, useEffect, useState } from 'react';
import {
  BedDouble,
  Building2,
  CheckCircle2,
  Edit3,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trash2,
  Zap
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { useRouter } from '../router/RouterContext.jsx';
import { apiRequest } from '../services/apiClient.js';
import { Breadcrumbs } from '../components/Breadcrumbs.jsx';
import { TableSkeletonRows } from '../components/Skeletons.jsx';
import { StaffRoomModal } from '../components/StaffRoomModal.jsx';
import { CreateHotelModal } from '../components/CreateHotelModal.jsx';
import { YieldAutopilotPanel } from '../components/YieldAutopilotPanel.jsx';

const ROOM_STATUSES = ['Available', 'Reserved', 'Occupied', 'Maintenance'];
const HOUSEKEEPING_STATUSES = ['Dirty', 'In Progress', 'Clean', 'Inspected'];

function badgeClass(status) {
  return `status-badge status-${String(status || '').toLowerCase().replace(/\s+/g, '')}`;
}

export function OperationsPage({ hotels, onDataMutated }) {
  const { isAdmin, isStaffOrAdmin } = useAuth();
  const { addToast } = useToast();
  const { navigate } = useRouter();

  const [hotelScope, setHotelScope] = useState('ALL');
  const [subTab, setSubTab] = useState('frontdesk');
  const [resFilter, setResFilter] = useState('ALL');
  const [hkFilter, setHkFilter] = useState('ALL');
  const [loading, setLoading] = useState(true);
  const [rooms, setRooms] = useState([]);
  const [reservations, setReservations] = useState([]);
  const [roomModalState, setRoomModalState] = useState({ open: false, mode: 'create', room: null });
  const [hotelModalOpen, setHotelModalOpen] = useState(false);

  const loadOperationsData = useCallback(async () => {
    if (!isStaffOrAdmin) return;
    setLoading(true);
    try {
      const qs = hotelScope !== 'ALL' ? `?hotelId=${encodeURIComponent(hotelScope)}` : '';
      const roomParams = new URLSearchParams();
      if (hotelScope !== 'ALL') roomParams.set('hotelId', hotelScope);
      if (isAdmin) roomParams.set('scope', 'mine');
      const roomQs = roomParams.toString() ? `?${roomParams.toString()}` : '';
      const [roomsRes, resRes] = await Promise.all([
        apiRequest(`/api/rooms${roomQs}`),
        apiRequest(`/api/reservations${qs}`)
      ]);
      setRooms(roomsRes.rooms || []);
      setReservations(resRes.reservations || []);
    } catch (err) {
      addToast(err.message, { type: 'error', title: 'Operations Load Failed' });
    } finally {
      setLoading(false);
    }
  }, [hotelScope, isStaffOrAdmin, isAdmin, addToast]);

  useEffect(() => {
    loadOperationsData();
  }, [loadOperationsData]);

  if (!isStaffOrAdmin) {
    return (
      <div className="page-transition">
        <Breadcrumbs items={[{ label: 'Staff Operations Console' }]} />
        <div className="card empty-state" style={{ padding: '56px 24px' }}>
          <ShieldAlert size={38} color="#e11d48" />
          <h2>Staff or Admin Role Required</h2>
          <p>Your account role does not permit front-desk check-in/out or room inventory operations.</p>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => navigate('/dashboard')}>
            Return to Overview
          </button>
        </div>
      </div>
    );
  }

  const handleQuickRoomUpdate = async (hotelId, roomId, patch) => {
    try {
      await apiRequest(`/api/rooms/${hotelId}/${roomId}`, { method: 'PATCH', body: patch });
      addToast(`Updated ${hotelId} • ${roomId}.`, { title: 'MongoDB Inventory Synced' });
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
        addToast(`Room ${hotelId} • ${roomId} created in MongoDB inventory.`, { title: 'Room Created' });
      } else {
        const { hotelId: _h, roomId: _r, ...updates } = payload;
        await apiRequest(`/api/rooms/${hotelId}/${roomId}`, { method: 'PATCH', body: updates });
        addToast(`Room ${hotelId} • ${roomId} updated.`, { title: 'Room Updated' });
      }
      loadOperationsData();
      onDataMutated();
    } catch (err) {
      addToast(err.message, { type: 'error', title: 'Save Failed' });
      throw err;
    }
  };

  const handleDeleteRoom = async (hotelId, roomId) => {
    try {
      await apiRequest(`/api/rooms/${hotelId}/${roomId}`, { method: 'DELETE' });
      addToast(`Room ${hotelId} • ${roomId} deleted.`, { title: 'Room Deleted' });
      loadOperationsData();
      onDataMutated();
    } catch (err) {
      addToast(err.message, { type: 'error', title: 'Delete Blocked' });
    }
  };

  const handleReservationAction = async (reservationId, action) => {
    try {
      const res = await apiRequest(`/api/reservations/${reservationId}/${action}`, { method: 'PATCH' });
      const notified = res.notifiedWaitlist?.length || 0;
      addToast(
        notified > 0
          ? `Reservation ${reservationId} (${action}) completed. ${notified} waitlist guest promoted!`
          : `Reservation ${reservationId} (${action}) completed.`,
        { title: 'Front Desk Updated' }
      );
      loadOperationsData();
      onDataMutated();
    } catch (err) {
      addToast(err.message, { type: 'error', title: 'Operation Failed' });
    }
  };

  const handleVerifyExpressPass = async (reservationId) => {
    try {
      const res = await apiRequest(`/api/reservations/${reservationId}/verify-express-pass`, { method: 'PATCH' });
      addToast(res.message || `Express Pass verified for ${reservationId}.`, {
        title: 'Zero-Queue Express Check-In'
      });
      loadOperationsData();
      onDataMutated();
    } catch (err) {
      addToast(err.message, { type: 'error', title: 'Verification Failed' });
    }
  };

  const filteredReservations =
    resFilter === 'ALL' ? reservations : reservations.filter((r) => r.bookingStatus === resFilter);

  const filteredHousekeeping =
    hkFilter === 'ALL'
      ? rooms
      : rooms.filter((r) => (r.housekeepingStatus || 'Clean') === hkFilter);

  return (
    <div className="page-transition" style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <Breadcrumbs items={[{ label: 'Staff Operations Console' }]} />

      <div
        className="card panel-card"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '14px',
          background: 'linear-gradient(120deg, #ffffff 0%, #f0fdfa 65%, #f0f9ff 100%)'
        }}
      >
        <div>
          <h1 style={{ fontSize: '1.38rem' }}>{isAdmin ? 'Owner Property & Operations Console' : 'Staff Operations Console'}</h1>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>
            {isAdmin
              ? `Managing ${hotels.length} owned hotel(s) with strict owner-level multi-tenant isolation.`
              : 'Live front-desk check-in/out board, one-click MongoDB room status manager, room CRUD, and housekeeping queue.'}
          </p>
        </div>

        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <select
            aria-label="Filter operations by Hotel ID"
            className="select"
            style={{ width: 'auto' }}
            value={hotelScope}
            onChange={(e) => setHotelScope(e.target.value)}
          >
            <option value="ALL">{isAdmin ? 'All My Owned Hotels' : 'All Properties'}</option>
            {hotels.map((h) => (
              <option key={h.hotelId} value={h.hotelId}>
                {h.hotelId} — {h.city}
              </option>
            ))}
          </select>

          <button type="button" className="btn btn-secondary btn-sm" onClick={loadOperationsData}>
            <RefreshCw size={14} />
            <span>Refresh</span>
          </button>

          {isAdmin && (
            <button
              type="button"
              className="btn btn-sky btn-sm"
              onClick={() => setHotelModalOpen(true)}
            >
              <Building2 size={15} />
              <span>+ New Hotel</span>
            </button>
          )}

          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={hotels.length === 0}
            onClick={() => setRoomModalState({ open: true, mode: 'create', room: null })}
          >
            <Plus size={15} />
            <span>Add Room</span>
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
          <h2>Create Your First Owned Hotel</h2>
          <p style={{ maxWidth: '500px', fontSize: '0.9rem' }}>
            Admin accounts only manage hotels and rooms they own. Register your first property to publish live suites in Guest Explorer and track real-time guest activity.
          </p>
          <button type="button" className="btn btn-primary" onClick={() => setHotelModalOpen(true)}>
            <Plus size={16} />
            <span>+ Create Your First Hotel</span>
          </button>
        </div>
      ) : (
        <>
          <div className="subtabs">
            <button
              type="button"
              className={`subtab ${subTab === 'frontdesk' ? 'active' : ''}`}
              onClick={() => setSubTab('frontdesk')}
            >
              <CheckCircle2 size={16} />
              <span>Front-Desk Board ({reservations.length})</span>
            </button>
            <button
              type="button"
              className={`subtab ${subTab === 'inventory' ? 'active' : ''}`}
              onClick={() => setSubTab('inventory')}
            >
              <BedDouble size={16} />
              <span>Room Status & Inventory ({rooms.length})</span>
            </button>
            <button
              type="button"
              className={`subtab ${subTab === 'housekeeping' ? 'active' : ''}`}
              onClick={() => setSubTab('housekeeping')}
            >
              <Sparkles size={16} />
              <span>Housekeeping Queue ({rooms.filter((r) => r.housekeepingStatus === 'Dirty' || r.housekeepingStatus === 'In Progress').length} Priority)</span>
            </button>
            <button
              type="button"
              className={`subtab ${subTab === 'yield' ? 'active' : ''}`}
              onClick={() => setSubTab('yield')}
            >
              <Zap size={16} />
              <span>Yield Autopilot</span>
            </button>
          </div>

      {loading ? (
        <div className="card panel-card">
          <TableSkeletonRows rows={5} cols={6} />
        </div>
      ) : (
        <>
          {subTab === 'frontdesk' && (
            <div className="card panel-card">
              <div className="panel-title">
                <div>
                  <h2 style={{ fontSize: '1.12rem' }}>Live Front-Desk Check-In / Check-Out Board</h2>
                  <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', fontWeight: 400 }}>
                    Check-In moves room to Occupied; Check-Out sets room Available + Dirty and notifies waitlisted guests.
                  </p>
                </div>

                <select
                  aria-label="Filter front desk reservations"
                  className="select"
                  style={{ width: 'auto' }}
                  value={resFilter}
                  onChange={(e) => setResFilter(e.target.value)}
                >
                  <option value="ALL">All Statuses</option>
                  <option value="Confirmed">Confirmed</option>
                  <option value="CheckedIn">CheckedIn</option>
                  <option value="CheckedOut">CheckedOut</option>
                  <option value="Cancelled">Cancelled</option>
                </select>
              </div>

              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Reservation & Pass</th>
                      <th>Guest</th>
                      <th>Hotel & Room</th>
                      <th>Stay Dates</th>
                      <th>Total</th>
                      <th>Status</th>
                      <th>Front Desk Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredReservations.map((res) => (
                      <tr key={res.reservationId}>
                        <td>
                          <div className="room-id-tag">{res.reservationId}</div>
                          {res.expressCheckIn?.code && (
                            <div style={{ marginTop: '4px', fontSize: '0.73rem' }}>
                              <span className="mono" style={{ fontWeight: 700, color: '#0f766e' }}>
                                {res.expressCheckIn.code}
                              </span>{' '}
                              <span className="facility-pill">{res.expressCheckIn.roomReadiness || 'READY'}</span>
                            </div>
                          )}
                        </td>
                        <td>
                          <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{res.guestName}</div>
                          <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                            {res.guestEmail}
                            {res.expressCheckIn?.arrivalWindow ? ` • Arrival ${res.expressCheckIn.arrivalWindow}` : ''}
                          </div>
                        </td>
                        <td>
                          <strong>{res.hotelId}</strong> • {res.roomId}
                          <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>{res.roomType}</div>
                        </td>
                        <td>
                          {res.checkInDate} → {res.checkOutDate}
                          <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>{res.nights} nights</div>
                        </td>
                        <td>
                          <strong className="mono">₹{Number(res.totalAmount).toFixed(2)}</strong>
                        </td>
                        <td>
                          <span className={badgeClass(res.bookingStatus)}>{res.bookingStatus}</span>
                        </td>
                        <td>
                          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                            {res.bookingStatus === 'Confirmed' && (
                              <>
                                <button
                                  type="button"
                                  className="btn btn-primary btn-sm"
                                  onClick={() => handleVerifyExpressPass(res.reservationId)}
                                >
                                  Verify Express Pass
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-sm"
                                  onClick={() => handleReservationAction(res.reservationId, 'check-in')}
                                >
                                  Check In
                                </button>
                              </>
                            )}
                            {res.bookingStatus === 'CheckedIn' && (
                              <button
                                type="button"
                                className="btn btn-sky btn-sm"
                                onClick={() => handleReservationAction(res.reservationId, 'check-out')}
                              >
                                Check Out
                              </button>
                            )}
                            {(res.bookingStatus === 'Confirmed' || res.bookingStatus === 'CheckedIn') && (
                              <button
                                type="button"
                                className="btn btn-danger-soft btn-sm"
                                onClick={() => handleReservationAction(res.reservationId, 'cancel')}
                              >
                                Cancel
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
          )}

          {subTab === 'inventory' && (
            <div className="card panel-card">
              <div className="panel-title">
                <div>
                  <h2 style={{ fontSize: '1.12rem' }}>One-Click Room Status Manager & MongoDB Inventory</h2>
                  <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', fontWeight: 400 }}>
                    Click any status pill to transition room availability immediately, or edit room pricing & facilities.
                  </p>
                </div>
              </div>

              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Hotel & Room</th>
                      <th>Type & Cap</th>
                      <th>Price / Night</th>
                      <th>One-Click Room Status</th>
                      <th>Inventory Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rooms.map((room) => (
                      <tr key={`${room.hotelId}-${room.roomId}`}>
                        <td>
                          <div style={{ fontWeight: 700, color: 'var(--text-primary)' }}>
                            {room.hotelId} • {room.roomId}
                          </div>
                          <div style={{ fontSize: '0.77rem', color: 'var(--text-muted)' }}>
                            {room.title} • {room.stayCategory || 'Hotel'} ({room.area || room.city})
                          </div>
                        </td>
                        <td>
                          <div>{room.roomType}</div>
                          <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                            {room.roomCapacity} guests • Floor {room.floor} • {(room.bookedRanges || []).length} booked range(s)
                          </div>
                        </td>
                        <td>
                          <strong className="mono">₹{room.pricesPerNight ?? room.pricePerNight}</strong> base
                          <div className="mono" style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                            Eff: ₹{room.effectivePricePerNight}
                          </div>
                        </td>
                        <td>
                          <div className="status-pill-btn-group">
                            {ROOM_STATUSES.map((statusOption) => (
                              <button
                                key={statusOption}
                                type="button"
                                className={`status-pill-btn ${room.roomStatus === statusOption ? 'active' : ''}`}
                                onClick={() =>
                                  room.roomStatus !== statusOption &&
                                  handleQuickRoomUpdate(room.hotelId, room.roomId, { roomStatus: statusOption })
                                }
                              >
                                {statusOption}
                              </button>
                            ))}
                          </div>
                        </td>
                        <td>
                          <div style={{ display: 'flex', gap: '6px' }}>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => setRoomModalState({ open: true, mode: 'edit', room })}
                            >
                              <Edit3 size={14} />
                              <span>Edit</span>
                            </button>
                            {isAdmin && (
                              <button
                                type="button"
                                className="btn btn-danger-soft btn-sm"
                                onClick={() => handleDeleteRoom(room.hotelId, room.roomId)}
                                title="Admin: Delete room"
                              >
                                <Trash2 size={14} />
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
          )}

          {subTab === 'housekeeping' && (
            <div className="card panel-card">
              <div className="panel-title">
                <div>
                  <h2 style={{ fontSize: '1.12rem' }}>Housekeeping Readiness Queue</h2>
                  <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', fontWeight: 400 }}>
                    Coordinate turnover states from Dirty → In Progress → Clean → Inspected.
                  </p>
                </div>

                <select
                  aria-label="Filter housekeeping state"
                  className="select"
                  style={{ width: 'auto' }}
                  value={hkFilter}
                  onChange={(e) => setHkFilter(e.target.value)}
                >
                  <option value="ALL">All Housekeeping States</option>
                  {HOUSEKEEPING_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>

              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Property & Room</th>
                      <th>Room Status</th>
                      <th>Current Housekeeping</th>
                      <th>Update Turnover State</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredHousekeeping.map((room) => (
                      <tr key={`${room.hotelId}-${room.roomId}`}>
                        <td>
                          <strong>{room.hotelId}</strong> • {room.roomId} ({room.roomType})
                          <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>Floor {room.floor}</div>
                        </td>
                        <td>
                          <span className={badgeClass(room.roomStatus)}>{room.roomStatus}</span>
                        </td>
                        <td>
                          <span className={badgeClass(room.housekeepingStatus || 'Clean')}>
                            {room.housekeepingStatus || 'Clean'}
                          </span>
                        </td>
                        <td>
                          <div className="status-pill-btn-group">
                            {HOUSEKEEPING_STATUSES.map((hk) => (
                              <button
                                key={hk}
                                type="button"
                                className={`status-pill-btn ${(room.housekeepingStatus || 'Clean') === hk ? 'active' : ''}`}
                                onClick={() =>
                                  (room.housekeepingStatus || 'Clean') !== hk &&
                                  handleQuickRoomUpdate(room.hotelId, room.roomId, { housekeepingStatus: hk })
                                }
                              >
                                {hk}
                              </button>
                            ))}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {subTab === 'yield' && (
            <YieldAutopilotPanel
              hotels={hotels}
              rooms={rooms}
              onUpdated={() => {
                loadOperationsData();
                onDataMutated();
              }}
            />
          )}
        </>
      )}
        </>
      )}

      <CreateHotelModal
        isOpen={hotelModalOpen}
        onClose={() => setHotelModalOpen(false)}
        onCreated={(createdHotel) => {
          setHotelScope(createdHotel.hotelId);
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
