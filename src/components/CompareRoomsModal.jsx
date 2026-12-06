import { useState } from 'react';
import { Check, MapPin, Users, X } from 'lucide-react';

export function CompareRoomsModal({ rooms, nights, onClose, onSelectRoom }) {
  const [splitGuests, setSplitGuests] = useState(2);

  if (!rooms || rooms.length === 0) return null;

  const safeNights = Math.max(1, Number(nights) || 1);

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="cmp-modal-title">
      <div className="modal-panel" style={{ maxWidth: '880px' }}>
        <div className="modal-header">
          <div>
            <h2 id="cmp-modal-title" style={{ fontSize: '1.26rem' }}>
              Smart Trip Planner & Side-by-Side Room Comparison
            </h2>
            <p style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
              Compare amenities, total {safeNights}-night trip cost, and group split-stay estimates before reserving.
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close comparison">
            <X size={16} />
          </button>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '12px',
            background: 'var(--bg-sky-soft)',
            border: '1px solid var(--accent-sky-border)',
            borderRadius: '12px',
            padding: '10px 14px',
            marginBottom: '16px'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.86rem', fontWeight: 600 }}>
            <Users size={16} color="#0284c7" />
            <span>Group / Split-Stay Cost Estimator:</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <label htmlFor="cmp-split-guests" style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
              Split across travelers:
            </label>
            <select
              id="cmp-split-guests"
              className="select"
              style={{ width: 'auto', padding: '6px 10px' }}
              value={splitGuests}
              onChange={(e) => setSplitGuests(Number(e.target.value))}
            >
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <option key={n} value={n}>
                  {n} Traveler{n > 1 ? 's' : ''}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Attribute</th>
                {rooms.map((r) => (
                  <th key={`${r.hotelId}-${r.roomId}`}>
                    <div>{r.title}</div>
                    <div style={{ fontSize: '0.72rem', fontWeight: 500, color: 'var(--accent-sky-hover)' }}>
                      {r.hotelId} • {r.roomId}
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>Location & Category</strong></td>
                {rooms.map((r) => (
                  <td key={`${r.hotelId}-${r.roomId}`}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontWeight: 600 }}>
                      <MapPin size={13} color="#0d9488" />
                      <span>{r.city || r.hotelCity} • {r.area}</span>
                    </div>
                    <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                      {r.stayCategory || 'Hotel'} • {r.zone || r.hotelZone}
                    </div>
                  </td>
                ))}
              </tr>
              <tr>
                <td><strong>Room Type & Cap</strong></td>
                {rooms.map((r) => (
                  <td key={`${r.hotelId}-${r.roomId}`}>
                    <strong>{r.roomType}</strong> • Up to {r.roomCapacity} guests
                  </td>
                ))}
              </tr>
              <tr>
                <td><strong>Effective Rate / Night</strong></td>
                {rooms.map((r) => (
                  <td key={`${r.hotelId}-${r.roomId}`}>
                    <strong className="mono" style={{ fontSize: '1.05rem', color: 'var(--text-primary)' }}>₹{r.effectivePricePerNight}</strong>
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{r.dynamicPricingLabel}</div>
                  </td>
                ))}
              </tr>
              <tr>
                <td><strong>Total Trip ({safeNights} nights + tax)</strong></td>
                {rooms.map((r) => {
                  const total = r.stayBreakdown?.totalAmount ?? Number((r.effectivePricePerNight * safeNights * 1.12).toFixed(2));
                  return (
                    <td key={`${r.hotelId}-${r.roomId}`}>
                      <strong className="mono" style={{ fontSize: '1.08rem', color: 'var(--accent-teal-hover)' }}>
                        ₹{total.toFixed(2)}
                      </strong>
                    </td>
                  );
                })}
              </tr>
              <tr>
                <td><strong>Est. Per Traveler ({splitGuests})</strong></td>
                {rooms.map((r) => {
                  const total = r.stayBreakdown?.totalAmount ?? Number((r.effectivePricePerNight * safeNights * 1.12).toFixed(2));
                  const perPerson = total / Math.min(splitGuests, r.roomCapacity);
                  return (
                    <td key={`${r.hotelId}-${r.roomId}`}>
                      <strong className="mono">₹{perPerson.toFixed(2)}</strong> / person
                      {splitGuests > r.roomCapacity && (
                        <div style={{ fontSize: '0.72rem', color: 'var(--status-warning)' }}>
                          Max capacity {r.roomCapacity}
                        </div>
                      )}
                    </td>
                  );
                })}
              </tr>
              <tr>
                <td><strong>Facilities</strong></td>
                {rooms.map((r) => (
                  <td key={`${r.hotelId}-${r.roomId}`}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                      {r.facilities.map((fac) => (
                        <span key={fac} className="facility-pill" style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                          <Check size={10} color="#0d9488" />
                          <span>{fac}</span>
                        </span>
                      ))}
                    </div>
                  </td>
                ))}
              </tr>
              <tr>
                <td />
                {rooms.map((r) => (
                  <td key={`${r.hotelId}-${r.roomId}`}>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={!r.isAvailableForDates}
                      onClick={() => {
                        onClose();
                        onSelectRoom(r);
                      }}
                    >
                      {r.isAvailableForDates ? 'Reserve Room' : 'Unavailable'}
                    </button>
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
