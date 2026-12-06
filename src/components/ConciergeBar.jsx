import { useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  MapPin,
  Search,
  Sparkles,
  Wand2
} from 'lucide-react';
import { apiRequest } from '../services/apiClient.js';
import { useToast } from '../context/ToastContext.jsx';
import { getRoomImage } from '../data/media.js';
import { SmartImage } from './SmartImage.jsx';

const QUICK_PROMPTS = [
  'Quiet beachfront stay in Chennai ECR under ₹6000',
  'Workspace inn near OMR or Whitefield with Wi-Fi',
  'Heritage villa in Goa or Mysuru for family of 4',
  'Luxury coastal suite in Mumbai under $300'
];

export function ConciergeBar({ checkIn, checkOut, guests, onSelectRecommendation }) {
  const { addToast } = useToast();
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);

  const runSearch = async (promptText) => {
    const clean = promptText.trim();
    if (clean.length < 2) {
      addToast('Describe what you are looking for (e.g., quiet Goa heritage villa).', { type: 'warning' });
      return;
    }
    setLoading(true);
    try {
      const res = await apiRequest('/api/concierge/recommend', {
        method: 'POST',
        body: {
          query: clean,
          ...(checkIn && checkOut && checkOut > checkIn ? { checkIn, checkOut } : {}),
          ...(guests ? { guests: Number(guests) } : {})
        }
      });
      setResult(res);
    } catch (err) {
      addToast(err.message, { type: 'error', title: 'Concierge Search Failed' });
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    runSearch(query);
  };

  return (
    <section className="glass-panel concierge-bar-wrap" aria-label="AI Stay Concierge">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '12px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <span className="match-score-pill">
            <Wand2 size={13} />
            <span>AI STAY CONCIERGE</span>
          </span>
          <strong style={{ fontSize: '0.96rem', color: 'var(--text-primary)' }}>
            Natural-Language Stay Matching & Dynamic Rate Scoring
          </strong>
        </div>
        {result?.recommendations && (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setResult(null)}
          >
            Clear Matches
          </button>
        )}
      </div>

      <form onSubmit={handleSubmit} className="concierge-input-row">
        <div className="concierge-input-box">
          <Sparkles size={17} className="concierge-input-icon" />
          <input
            type="text"
            className="concierge-input"
            aria-label="Ask AI Stay Concierge"
            placeholder="Try: 'Quiet coastal stay in Chennai ECR under ₹6000 with breakfast'"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <button type="submit" className="btn btn-primary" disabled={loading}>
          <Search size={15} />
          <span>{loading ? 'Ranking Stays...' : 'Ask Concierge'}</span>
        </button>
      </form>

      <div className="chip-group" style={{ marginTop: '11px' }}>
        {QUICK_PROMPTS.map((chip) => (
          <button
            key={chip}
            type="button"
            className={`filter-chip ${query === chip ? 'selected' : ''}`}
            onClick={() => {
              setQuery(chip);
              runSearch(chip);
            }}
          >
            {chip}
          </button>
        ))}
      </div>

      {loading && (
        <div className="concierge-grid">
          {[0, 1, 2].map((idx) => (
            <div key={idx} className="concierge-card shimmer-foil">
              <div className="skeleton aspect-16-10" style={{ width: '100%', borderRadius: '12px' }} />
              <div className="skeleton" style={{ width: '75%', height: '16px' }} />
              <div className="skeleton" style={{ width: '50%', height: '14px' }} />
            </div>
          ))}
        </div>
      )}

      {!loading && result && (
        <div style={{ marginTop: '14px' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center', fontSize: '0.78rem', color: 'var(--text-muted)' }}>
            <span>Top {result.recommendations.length} ranked for:</span>
            {result.parsedIntent?.locations?.map((loc) => (
              <span key={loc} className="facility-pill" style={{ background: '#e6f4f1', color: '#0f766e' }}>
                {loc}
              </span>
            ))}
            {result.parsedIntent?.vibes?.map((vibe) => (
              <span key={vibe} className="facility-pill" style={{ background: '#f0f9ff', color: '#0369a1' }}>
                {vibe}
              </span>
            ))}
            {result.parsedIntent?.budget && (
              <span className="facility-pill" style={{ background: '#fdf6ec', color: '#b45309' }}>
                {result.parsedIntent.budget}
              </span>
            )}
          </div>

          <div className="concierge-grid">
            {result.recommendations.map((rec, idx) => (
              <article
                key={`${rec.hotelId}-${rec.roomId}`}
                className="concierge-card luxury-card-hover stagger-reveal"
                style={{ '--stagger-index': idx }}
              >
                <div style={{ position: 'relative', borderRadius: '12px', overflow: 'hidden' }} className="aspect-16-10">
                  <SmartImage
                    src={getRoomImage(rec)}
                    alt={rec.title}
                    fallbackTitle={rec.title}
                    className="ken-burns-img"
                    style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                  />
                  <div className="media-overlay-badge">
                    <span className="match-score-pill">{rec.matchScore}/100 Match</span>
                    <span className={`status-badge ${rec.available ? 'status-available' : 'status-reserved'}`}>
                      {rec.available ? 'Instant' : 'Limited'}
                    </span>
                  </div>
                </div>

                <div>
                  <div style={{ fontSize: '0.74rem', fontWeight: 700, color: '#0f766e' }}>
                    {rec.hotelId} • {rec.roomId} ({rec.roomType})
                  </div>
                  <h3 style={{ fontSize: '0.98rem', marginTop: '2px' }}>{rec.title}</h3>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '0.77rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                    <MapPin size={12} color="#0f766e" />
                    <span>{rec.hotelName} • {rec.city}</span>
                  </div>
                </div>

                <div className="facilities-list">
                  {(rec.matchReasons || []).map((reason) => (
                    <span key={reason} className="facility-pill" style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                      <CheckCircle2 size={10} color="#0f766e" />
                      <span>{reason}</span>
                    </span>
                  ))}
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 'auto', paddingTop: '8px', borderTop: '1px dashed var(--border-light)' }}>
                  <div>
                    <div className="price-main" style={{ fontSize: '1.18rem' }}>
                      ${rec.dynamicNightlyRate}
                      <span className="price-unit"> / night</span>
                    </div>
                    <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>{rec.savingsOrSurgeLabel}</div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => onSelectRecommendation(rec)}
                  >
                    <span>Book</span>
                    <ArrowRight size={13} />
                  </button>
                </div>
              </article>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
