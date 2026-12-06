import { useEffect, useState } from 'react';
import { Building2, Sparkles, X } from 'lucide-react';
import { apiRequest } from '../services/apiClient.js';
import { useToast } from '../context/ToastContext.jsx';
import { validateHotelForm } from '../utils/formatting.js';
import { SmartImage } from './SmartImage.jsx';

const STAY_CATEGORIES = ['Hotel', 'Inn', 'Heritage Hotel', 'Resort', 'Boutique', 'Business'];
const AMENITY_CHOICES = [
  'High-Speed Wi-Fi',
  '24x7 Front Desk',
  'Pool',
  'Spa',
  'Co-Working Lounge',
  'EV Charging',
  'Airport Shuttle',
  'Breakfast Included'
];

export function CreateHotelModal({ isOpen, mode = 'create', initialHotel = null, onClose, onSaved }) {
  const { addToast } = useToast();
  const [name, setName] = useState('');
  const [city, setCity] = useState('Chennai');
  const [zone, setZone] = useState('ECR & OMR');
  const [address, setAddress] = useState('');
  const [stayCategory, setStayCategory] = useState('Hotel');
  const [description, setDescription] = useState('');
  const [heroImageUrl, setHeroImageUrl] = useState('');
  const [checkInTime, setCheckInTime] = useState('14:00');
  const [checkOutTime, setCheckOutTime] = useState('11:00');
  const [publishedStatus, setPublishedStatus] = useState('published');
  const [rating, setRating] = useState('4.8');
  const [baseAmenities, setBaseAmenities] = useState(['High-Speed Wi-Fi', '24x7 Front Desk']);
  const [occupancyPricingEnabled, setOccupancyPricingEnabled] = useState(true);
  const [errors, setErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setErrors({});
    if (mode === 'edit' && initialHotel) {
      setName(initialHotel.name || '');
      setCity(initialHotel.city || '');
      setZone(initialHotel.zone || '');
      setAddress(initialHotel.address || '');
      setStayCategory(initialHotel.stayCategory || 'Hotel');
      setDescription(initialHotel.description || '');
      setHeroImageUrl(initialHotel.heroImageUrl || '');
      setCheckInTime(initialHotel.checkInTime || '14:00');
      setCheckOutTime(initialHotel.checkOutTime || '11:00');
      setPublishedStatus(initialHotel.publishedStatus || 'published');
      setRating(String(initialHotel.starRating || 4.7));
      setBaseAmenities(initialHotel.baseAmenities?.length ? initialHotel.baseAmenities : ['High-Speed Wi-Fi', '24x7 Front Desk']);
      setOccupancyPricingEnabled(initialHotel.occupancyPricingEnabled !== false);
    } else {
      setName('');
      setCity('Chennai');
      setZone('ECR & OMR');
      setAddress('');
      setStayCategory('Hotel');
      setDescription('');
      setHeroImageUrl('');
      setCheckInTime('14:00');
      setCheckOutTime('11:00');
      setPublishedStatus('published');
      setRating('4.8');
      setBaseAmenities(['High-Speed Wi-Fi', '24x7 Front Desk']);
      setOccupancyPricingEnabled(true);
    }
  }, [isOpen, mode, initialHotel]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, submitting, onClose]);

  if (!isOpen) return null;

  const toggleAmenity = (item) => {
    setBaseAmenities((prev) =>
      prev.includes(item) ? (prev.length > 1 ? prev.filter((x) => x !== item) : prev) : [...prev, item]
    );
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const validation = validateHotelForm({ name, city, address, description, heroImageUrl });
    setErrors(validation);
    if (Object.keys(validation).length > 0) return;

    setSubmitting(true);
    try {
      const payload = {
        name: name.trim(),
        city: city.trim(),
        zone: zone.trim() || city.trim(),
        address: address.trim(),
        stayCategory,
        description: description.trim(),
        heroImageUrl: heroImageUrl.trim(),
        checkInTime: checkInTime.trim() || '14:00',
        checkOutTime: checkOutTime.trim() || '11:00',
        publishedStatus,
        rating: Number(rating),
        baseAmenities,
        occupancyPricingEnabled
      };
      const res = mode === 'edit' && initialHotel
        ? await apiRequest(`/api/hotels/${initialHotel.hotelId}`, { method: 'PATCH', body: payload })
        : await apiRequest('/api/hotels', { method: 'POST', body: payload });
      addToast(
        mode === 'edit'
          ? `Updated ${res.hotel.name} (${res.hotel.hotelId}).`
          : `Created ${res.hotel.name} (${res.hotel.hotelId}). Now add rooms to go live!`,
        { title: mode === 'edit' ? 'Property Updated' : 'Property Registered' }
      );
      onSaved?.(res.hotel);
      onClose();
    } catch (err) {
      addToast(err.message, { type: 'error', title: mode === 'edit' ? 'Property Update Failed' : 'Hotel Creation Failed' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={mode === 'edit' ? 'Edit hotel property' : 'Create new hotel property'}>
      <div className="modal-card" style={{ maxWidth: '660px', maxHeight: '90vh', overflowY: 'auto' }}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <div className="brand-mark" style={{ width: '34px', height: '34px' }}>
              <Building2 size={17} />
            </div>
            <div>
              <h2 style={{ fontSize: '1.15rem' }}>
                {mode === 'edit' ? `Edit ${initialHotel?.name}` : 'Register Owned Property'}
              </h2>
              <p style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                Owned strictly by your Hotel Partner account; published properties go live for travelers.
              </p>
            </div>
          </div>
          <button type="button" className="icon-pill-btn" onClick={onClose} aria-label="Close modal">
            <X size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }} noValidate>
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
              {errors.name && <span className="field-error">{errors.name}</span>}
            </div>

            <div className="field">
              <label htmlFor="htl-cat">Property Category</label>
              <select id="htl-cat" className="select" value={stayCategory} onChange={(e) => setStayCategory(e.target.value)}>
                {STAY_CATEGORIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 100px', gap: '12px' }}>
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
              {errors.city && <span className="field-error">{errors.city}</span>}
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
            {errors.address && <span className="field-error">{errors.address}</span>}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 120px 120px 140px', gap: '12px' }}>
            <div className="field">
              <label htmlFor="htl-img">Hero Image URL (Optional)</label>
              <input
                id="htl-img"
                className="input"
                type="url"
                placeholder="https://images.unsplash.com/..."
                value={heroImageUrl}
                onChange={(e) => setHeroImageUrl(e.target.value)}
              />
              {errors.heroImageUrl && <span className="field-error">{errors.heroImageUrl}</span>}
            </div>
            <div className="field">
              <label htmlFor="htl-checkin-time">Check-In</label>
              <input
                id="htl-checkin-time"
                className="input mono"
                type="text"
                value={checkInTime}
                onChange={(e) => setCheckInTime(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="htl-checkout-time">Check-Out</label>
              <input
                id="htl-checkout-time"
                className="input mono"
                type="text"
                value={checkOutTime}
                onChange={(e) => setCheckOutTime(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="htl-pub-status">Visibility</label>
              <select
                id="htl-pub-status"
                className="select"
                value={publishedStatus}
                onChange={(e) => setPublishedStatus(e.target.value)}
              >
                <option value="published">Published (Live)</option>
                <option value="draft">Draft (Hidden)</option>
              </select>
            </div>
          </div>

          {heroImageUrl.trim() && (
            <div style={{ borderRadius: '12px', overflow: 'hidden', height: '130px', border: '1px solid var(--border-light)' }}>
              <SmartImage
                src={heroImageUrl.trim()}
                alt={name || 'Property hero preview'}
                fallbackTitle={name || 'Property Preview'}
                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
              />
            </div>
          )}

          <div className="field">
            <label htmlFor="htl-desc">Property Overview & Tagline</label>
            <textarea
              id="htl-desc"
              className="textarea"
              rows={2}
              placeholder="Ocean-facing sanctuary designed for tech leaders and coastal retreats."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              required
            />
            {errors.description && <span className="field-error">{errors.description}</span>}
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
            <span>Enable Autonomous Occupancy Dynamic Pricing & Yield Autopilot</span>
          </label>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '6px' }}>
            <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={submitting}>
              <Sparkles size={14} />
              <span>{submitting ? 'Saving...' : mode === 'edit' ? 'Save Property Updates' : 'Create Property'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
