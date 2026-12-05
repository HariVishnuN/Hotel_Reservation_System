import { ChevronRight, Home } from 'lucide-react';
import { useRouter } from '../router/RouterContext.jsx';

export function Breadcrumbs({ items }) {
  const { navigate } = useRouter();

  return (
    <nav className="breadcrumbs" aria-label="Breadcrumb">
      <button type="button" className="breadcrumb-link" onClick={() => navigate('/dashboard')}>
        <Home size={13} />
        <span>AetherStay Cloud</span>
      </button>
      {items.map((item, idx) => (
        <span key={item.label} className="breadcrumb-segment">
          <ChevronRight size={13} color="#94a3b8" />
          {item.to && idx < items.length - 1 ? (
            <button type="button" className="breadcrumb-link" onClick={() => navigate(item.to)}>
              {item.label}
            </button>
          ) : (
            <span className="breadcrumb-current">{item.label}</span>
          )}
        </span>
      ))}
    </nav>
  );
}
