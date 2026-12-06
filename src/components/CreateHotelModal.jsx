import { useState } from 'react';
import { Building2, Sparkles, X } from 'lucide-react';
import { apiRequest } from '../services/apiClient.js';
import { useToast } from '../context/ToastContext.jsx';

const STAY_CATEGORIES = ['Hotel', 'Inn', 'Heritage Hotel', 'Resort', 'Boutique', 'Business'];
const AMENITY_CHOICES = ['High-Speed Wi-Fi', '24x7 Front Desk', 'Pool', 'Spa', 'Co-Working Lounge', 'EV Charging', 'Airport Shuttle', 'Breakfast Included'];

export function CreateHotelModal({ isOpen, onClose, onCreated }) {
  const { addToast } = useToast();
  const [name, setName] = useState('');
  const [city, setCity] = useState('Chennai');
  const [zone, setZone] = useState('ECR & OMR');
  const [address, setAddress] = useState('');
  const [stayCategory, setStayCategory] = useState('Hotel');
  const [description, setDescription] = useState('');
  const [rating, setRating] = useState('4.8');
  const [baseAmenities, setBaseAmenities] = useState(['High-Speed Wi-Fi', '24x7 Front Desk']);
  const [occupancyPricingEnabled, setOccupancyPricingEnabled] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  if (!isOpen) return null;

  const toggleAmenity = (item) => {
    setBaseAmenities((prev) =>
      prev.includes(item) ? (prev.length > 1 ? prev.filter((x) => x !== item) : prev) : [...prev, item]
    );
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await apiRequest('/api/hotels', {
        method: 'POST',
        body: {
          name: name.trim(),
          city: city.trim(),
          zone: zone.trim(),
          address: address.trim(),
          stayCategory,
          description: description.trim(),
          rating: Number(rating),
          baseAmenities,
          occupancyPricingEnabled
        }
      });
      addToast(`Created ${res.hotel.name} (${res.hotel.hotelId}). Now add rooms to go live!`, {
        title: 'Property Registered'
      });
      setName('');
      setAddress('');
      setDescription('');
      onCreated(res.hotel);
      onClose();
    } catch (err) {
      addToast(err.message, { type: 'error', title: 'Hotel Creation Failed' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Create new hotel property">
      <div className="modal-card" style={{ maxWidth: '620px' }}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <div className="brand-mark" style={{ width: '34px', height: '34px' }}>
              <Building2 size={17} />
            </div>
            <div>
              <h2 style={{ fontSize: '1.15rem' }}>Register Owned Property</h2>
              <p style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                Scoped strictly to your Admin owner account and visible live to Guests.
              </p>
            </div>
          </div>
          <button type="button" className="icon-pill-btn" onClick={onClose} aria-label="Close modal">
            <X size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
            <div className="field">
              <label htmlFor="htl-name">Hotel Name</label>
              <input
                id="htl-name"
                className="input"
                type="text"
                placeholder="e.g., AetherStay Kovalam Cove"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </div>

            <div className="field">
              <label htmlFor="htl-cat">Property Category</label>
              <select
                id="htl-cat"
                className="select"
                value={stayCategory}
                onChange={(e) => setStayCategory(e.target.value)}
              >
                {STAY_CATEGORIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 110px', gap: '12px' }}>
            <div className="field">
              <label htmlFor="htl-city">City</label>
              <input
                id="htl-city"
                className="input"
                type="text"
                placeholder="Chennai"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                required
              />
            </div>

            <div className="field">
              <label htmlFor="htl-zone">Locality / Zone</label>
              <input
                id="htl-zone"
                className="input"
                type="text"
                placeholder="ECR Coastal Corridor"
                value={zone}
                onChange={(e) => setZone(e.target.value)}
                required
              />
            </div>

            <div className="field">
              <label htmlFor="htl-rating">Rating</label>
              <input
                id="htl-rating"
                className="input"
                type="number"
                step="0.1"
                min="1"
                max="5"
                value={rating}
                onChange={(e) => setRating(e.target.value)}
                required
              />
            </div>
          </div>

          <div className="field">
            <label htmlFor="htl-addr">Street Address / Landmark</label>
            <input
              id="htl-addr"
              className="input"
              type="text"
              placeholder="18 East Coast Road, Kovalam, Chennai"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              required
            />
          </div>

          <div className="field">
            <label htmlFor="htl-desc">Property Overview</label>
            <textarea
              id="htl-desc"
              className="textarea"
              rows={2}
              placeholder="Ocean-facing sanctuary designed for tech leaders and coastal retreats."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              required
            />
          </div>

          <div className="field">
            <label>Base Amenities</label>
            <div className="chip-group">
              {AMENITY_CHOICES.map((item) => (
                <button
                  key={item}
                  type="button"
                  className={`filter-chip ${baseAmenities.includes(item) ? 'selected' : ''}`}
                  onClick={() => toggleAmenity(item)}
                >
                  {item}
                </button>
              ))}
            </div>
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.84rem', fontWeight: 500, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={occupancyPricingEnabled}
              onChange={(e) => setOccupancyPricingEnabled(e.target.checked)}
            />
            <span>Enable Autonomous Occupancy Dynamic Pricing & Yield Autopilot on launch</span>
          </label>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '6px' }}>
            <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={submitting}>
              <Sparkles size={14} />
              <span>{submitting ? 'Creating Property...' : 'Create Property'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
