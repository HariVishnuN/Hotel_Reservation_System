import { useEffect, useState } from 'react';
import { Save, X } from 'lucide-react';

const ROOM_TYPES = ['Standard', 'Deluxe', 'Executive Suite', 'Family Villa', 'Presidential Suite'];
const ROOM_STATUSES = ['Available', 'Reserved', 'Occupied', 'Maintenance'];
const HOUSEKEEPING_STATUSES = ['Clean', 'Dirty', 'In Progress', 'Inspected'];
const FACILITY_PRESETS = [
  'Wi-Fi',
  'AC',
  'Workspace',
  'Breakfast Included',
  'Ocean View',
  'Balcony',
  'Mini Bar',
  'Smart TV',
  'Spa Access',
  'Airport Shuttle'
];

export function StaffRoomModal({ isOpen, mode, initialRoom, hotels, onClose, onSave }) {
  const [hotelId, setHotelId] = useState(hotels[0]?.hotelId || 'HTL-BLR-01');
  const [roomId, setRoomId] = useState('');
  const [roomType, setRoomType] = useState('Deluxe');
  const [roomCapacity, setRoomCapacity] = useState(2);
  const [pricePerNight, setPricePerNight] = useState(160);
  const [roomStatus, setRoomStatus] = useState('Available');
  const [housekeepingStatus, setHousekeepingStatus] = useState('Clean');
  const [floor, setFloor] = useState(2);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [facilities, setFacilities] = useState(['Wi-Fi', 'AC', 'Smart TV']);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    if (mode === 'edit' && initialRoom) {
      setHotelId(initialRoom.hotelId);
      setRoomId(initialRoom.roomId);
      setRoomType(initialRoom.roomType);
      setRoomCapacity(initialRoom.roomCapacity);
      setPricePerNight(initialRoom.pricesPerNight ?? initialRoom.pricePerNight);
      setRoomStatus(initialRoom.roomStatus);
      setHousekeepingStatus(initialRoom.housekeepingStatus || 'Clean');
      setFloor(initialRoom.floor || 1);
      setTitle(initialRoom.title || '');
      setDescription(initialRoom.description || '');
      setFacilities(initialRoom.facilities || ['Wi-Fi', 'AC']);
    } else {
      setHotelId(hotels[0]?.hotelId || 'HTL-BLR-01');
      setRoomId('');
      setRoomType('Deluxe');
      setRoomCapacity(2);
      setPricePerNight(165);
      setRoomStatus('Available');
      setHousekeepingStatus('Clean');
      setFloor(2);
      setTitle('');
      setDescription('');
      setFacilities(['Wi-Fi', 'AC', 'Workspace', 'Smart TV']);
    }
  }, [isOpen, mode, initialRoom, hotels]);

  if (!isOpen) return null;

  const toggleFacility = (fac) => {
    setFacilities((prev) =>
      prev.includes(fac) ? (prev.length > 1 ? prev.filter((item) => item !== fac) : prev) : [...prev, fac]
    );
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSave({
        mode,
        hotelId,
        roomId: roomId.trim().toUpperCase(),
        payload: {
          hotelId,
          roomId: roomId.trim().toUpperCase(),
          roomType,
          roomCapacity: Number(roomCapacity),
          pricePerNight: Number(pricePerNight),
          roomStatus,
          housekeepingStatus,
          floor: Number(floor),
          title: title.trim(),
          description: description.trim(),
          facilities
        }
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="room-modal-title">
      <div className="modal-panel" style={{ maxWidth: '620px' }}>
        <div className="modal-header">
          <div>
            <h2 id="room-modal-title" style={{ fontSize: '1.22rem' }}>
              {mode === 'edit' ? `Update Room ${hotelId} • ${roomId}` : 'Add Room to MongoDB Inventory'}
            </h2>
            <p style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
              Changes sync atomically with versioned optimistic concurrency in MongoDB.
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close modal">
            <X size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
            <div className="field">
              <label htmlFor="rm-hotel">Hotel ID</label>
              <select
                id="rm-hotel"
                className="select"
                value={hotelId}
                disabled={mode === 'edit'}
                onChange={(e) => setHotelId(e.target.value)}
              >
                {hotels.map((h) => (
                  <option key={h.hotelId} value={h.hotelId}>
                    {h.hotelId} — {h.city}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label htmlFor="rm-id">Room ID</label>
              <input
                id="rm-id"
                className="input"
                type="text"
                placeholder="e.g., RM-405"
                value={roomId}
                disabled={mode === 'edit'}
                onChange={(e) => setRoomId(e.target.value)}
                required
              />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '12px' }}>
            <div className="field">
              <label htmlFor="rm-type">Room Type</label>
              <select
                id="rm-type"
                className="select"
                value={roomType}
                onChange={(e) => setRoomType(e.target.value)}
              >
                {ROOM_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label htmlFor="rm-cap">Capacity</label>
              <input
                id="rm-cap"
                className="input"
                type="number"
                min="1"
                max="12"
                value={roomCapacity}
                onChange={(e) => setRoomCapacity(e.target.value)}
                required
              />
            </div>

            <div className="field">
              <label htmlFor="rm-price">Base Price / Night (₹)</label>
              <input
                id="rm-price"
                className="input"
                type="number"
                min="20"
                max="500000"
                step="5"
                value={pricePerNight}
                onChange={(e) => setPricePerNight(e.target.value)}
                required
              />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '12px' }}>
            <div className="field">
              <label htmlFor="rm-status">Room Status</label>
              <select
                id="rm-status"
                className="select"
                value={roomStatus}
                onChange={(e) => setRoomStatus(e.target.value)}
              >
                {ROOM_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label htmlFor="rm-hk">Housekeeping</label>
              <select
                id="rm-hk"
                className="select"
                value={housekeepingStatus}
                onChange={(e) => setHousekeepingStatus(e.target.value)}
              >
                {HOUSEKEEPING_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label htmlFor="rm-floor">Floor</label>
              <input
                id="rm-floor"
                className="input"
                type="number"
                min="1"
                max="99"
                value={floor}
                onChange={(e) => setFloor(e.target.value)}
                required
              />
            </div>
          </div>

          <div className="field">
            <label htmlFor="rm-title">Room Title</label>
            <input
              id="rm-title"
              className="input"
              type="text"
              placeholder="e.g., Sunlit Executive Corner Suite"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
            />
          </div>

          <div className="field">
            <label htmlFor="rm-desc">Description</label>
            <textarea
              id="rm-desc"
              className="textarea"
              rows={2}
              placeholder="Brief highlight of views, layout, and furnishings..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              required
            />
          </div>

          <div className="field">
            <label>Facilities (Select at least one)</label>
            <div className="chip-group">
              {FACILITY_PRESETS.map((fac) => (
                <button
                  key={fac}
                  type="button"
                  className={`filter-chip ${facilities.includes(fac) ? 'selected' : ''}`}
                  onClick={() => toggleFacility(fac)}
                >
                  {fac}
                </button>
              ))}
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '6px' }}>
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              <Save size={15} />
              <span>{saving ? 'Saving...' : mode === 'edit' ? 'Save Updates' : 'Create Room'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
