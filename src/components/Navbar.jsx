import {
  Activity,
  BedDouble,
  Building2,
  CalendarCheck2,
  Cloud,
  LayoutDashboard,
  LogOut,
  ShieldCheck,
  User,
  Wrench
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { useRouter } from '../router/RouterContext.jsx';

export function Navbar({ waitlistNotifiedCount }) {
  const { user, cloudMode, cloudHealth, isStaffOrAdmin, logout } = useAuth();
  const { pathname, navigate } = useRouter();

  const handleSignOut = () => {
    logout();
    navigate('/auth', { replace: true });
  };

  const cloudTooltip = cloudHealth
    ? `${cloudMode === 'cloud' ? 'Live Cloud' : 'Emulator'} • Region: ${cloudHealth.region || 'local'} | MongoDB: ${cloudHealth.mongodb?.cluster || 'local'} (${cloudHealth.mongodb?.latencyMs ?? '-'}ms) | Supabase: ${cloudHealth.supabase?.host || 'local'} (${cloudHealth.supabase?.latencyMs ?? '-'}ms)`
    : 'Checking cloud health...';

  return (
    <div className="floating-navbar-shell">
      <header className="navbar floating-navbar">
        <div className="container navbar-inner">
        <button type="button" className="brand" onClick={() => navigate('/dashboard')}>
          <div className="brand-mark">
            <Building2 size={21} />
          </div>
          <div>
            <div className="brand-title">AetherStay Cloud</div>
            <div className="brand-sub">Smart Hybrid Cloud Reservation Platform</div>
          </div>
        </button>

        <nav className="nav-tabs" aria-label="Primary navigation">
          <button
            type="button"
            className={`nav-tab ${pathname === '/dashboard' || pathname === '/' ? 'active' : ''}`}
            onClick={() => navigate('/dashboard')}
          >
            <LayoutDashboard size={15} />
            <span>Overview</span>
          </button>

          <button
            type="button"
            className={`nav-tab ${pathname === '/rooms' ? 'active' : ''}`}
            onClick={() => navigate('/rooms')}
          >
            <BedDouble size={15} />
            <span>Room Explorer</span>
          </button>

          <button
            type="button"
            className={`nav-tab ${pathname === '/bookings' ? 'active' : ''}`}
            onClick={() => navigate('/bookings')}
          >
            <CalendarCheck2 size={15} />
            <span>My Stays</span>
            {waitlistNotifiedCount > 0 && (
              <span className="badge-count" title="Waitlist availability alert">
                {waitlistNotifiedCount}
              </span>
            )}
          </button>

          {isStaffOrAdmin && (
            <>
              <button
                type="button"
                className={`nav-tab ${pathname === '/operations' ? 'active' : ''}`}
                onClick={() => navigate('/operations')}
              >
                <Wrench size={15} />
                <span>Operations</span>
              </button>

              <button
                type="button"
                className={`nav-tab ${pathname === '/analytics' ? 'active' : ''}`}
                onClick={() => navigate('/analytics')}
              >
                <Activity size={15} />
                <span>Analytics</span>
              </button>
            </>
          )}
        </nav>

        <div className="nav-actions">
          <span
            className={`cloud-pill ${cloudMode === 'cloud' ? 'live' : ''}`}
            title={cloudTooltip}
          >
            <span className="cloud-dot" />
            <Cloud size={13} />
            <span>{cloudMode === 'cloud' ? 'Live Cloud (Supabase + MongoDB Atlas)' : 'Cloud Emulator'}</span>
          </span>

          {user && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <div
                className="btn btn-secondary btn-sm"
                style={{ cursor: 'default' }}
                title={user.email}
              >
                {isStaffOrAdmin ? <ShieldCheck size={15} color="#0d9488" /> : <User size={15} color="#0284c7" />}
                <span>{user.fullName.split(' ')[0]}</span>
                <span
                  style={{
                    fontSize: '0.68rem',
                    textTransform: 'uppercase',
                    padding: '2px 6px',
                    borderRadius: '999px',
                    background: isStaffOrAdmin ? 'var(--bg-teal-soft)' : 'var(--bg-sky-soft)',
                    color: isStaffOrAdmin ? 'var(--accent-teal-hover)' : 'var(--accent-sky-hover)'
                  }}
                >
                  {user.role}
                </span>
              </div>

              <button
                type="button"
                className="btn btn-danger-soft btn-sm"
                onClick={handleSignOut}
                aria-label="Sign out"
                title="Sign out"
              >
                <LogOut size={14} />
                <span>Sign Out</span>
              </button>
            </div>
          )}
          </div>
        </div>
      </header>
    </div>
  );
}
