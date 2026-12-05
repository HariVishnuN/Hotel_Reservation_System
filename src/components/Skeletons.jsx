export function RoomCardSkeletonGrid({ count = 6 }) {
  return (
    <div className="rooms-grid" aria-label="Loading rooms">
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className="card" style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <div className="skeleton" style={{ width: '42%', height: '22px' }} />
            <div className="skeleton" style={{ width: '24%', height: '22px', borderRadius: '999px' }} />
          </div>
          <div className="skeleton" style={{ width: '75%', height: '20px' }} />
          <div className="skeleton" style={{ width: '100%', height: '38px' }} />
          <div style={{ display: 'flex', gap: '8px' }}>
            <div className="skeleton" style={{ width: '64px', height: '22px', borderRadius: '999px' }} />
            <div className="skeleton" style={{ width: '74px', height: '22px', borderRadius: '999px' }} />
            <div className="skeleton" style={{ width: '60px', height: '22px', borderRadius: '999px' }} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '8px', alignItems: 'center' }}>
            <div className="skeleton" style={{ width: '35%', height: '30px' }} />
            <div className="skeleton" style={{ width: '38%', height: '38px', borderRadius: '12px' }} />
          </div>
        </div>
      ))}
    </div>
  );
}

export function KpiSkeletonGrid({ count = 4 }) {
  return (
    <div className="kpi-grid" aria-label="Loading metrics">
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className="card kpi-card">
          <div className="skeleton" style={{ width: '55%', height: '16px' }} />
          <div className="skeleton" style={{ width: '45%', height: '32px' }} />
          <div className="skeleton" style={{ width: '70%', height: '14px' }} />
        </div>
      ))}
    </div>
  );
}

export function TableSkeletonRows({ rows = 4, cols = 6 }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', padding: '12px 0' }}>
      {Array.from({ length: rows }).map((_, rIdx) => (
        <div key={rIdx} style={{ display: 'grid', gridTemplateColumns: `repeat(${cols}, 1fr)`, gap: '12px' }}>
          {Array.from({ length: cols }).map((__, cIdx) => (
            <div key={cIdx} className="skeleton" style={{ height: '20px' }} />
          ))}
        </div>
      ))}
    </div>
  );
}
