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
import { motion } from 'framer-motion';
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

  const navItems = [
    { path: '/dashboard', label: 'Overview', icon: LayoutDashboard, active: pathname === '/dashboard' || pathname === '/' },
    { path: '/rooms', label: 'Room Explorer', icon: BedDouble, active: pathname === '/rooms' },
    { path: '/bookings', label: 'My Stays', icon: CalendarCheck2, badge: waitlistNotifiedCount, active: pathname === '/bookings' },
    ...(isStaffOrAdmin
      ? [
          { path: '/operations', label: 'Operations', icon: Wrench, active: pathname === '/operations' },
          { path: '/analytics', label: 'Analytics', icon: Activity, active: pathname === '/analytics' }
        ]
      : [])
  ];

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
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.path}
                  type="button"
                  className={`nav-tab ${item.active ? 'active' : ''}`}
                  onClick={() => navigate(item.path)}
                >
                  {item.active && (
                    <motion.span
                      layoutId="activeNavPill"
                      className="nav-active-pill"
                      transition={{ type: 'spring', stiffness: 380, damping: 30 }}
                    />
                  )}
                  <span className="nav-tab-content">
                    <Icon size={15} />
                    <span>{item.label}</span>
                    {item.badge > 0 && (
                      <span className="badge-count" title="Waitlist priority alert">
                        {item.badge}
                      </span>
                    )}
                  </span>
                </button>
              );
            })}
          </nav>

          <div className="nav-actions">
            <span className={`cloud-pill ${cloudMode === 'cloud' ? 'live' : ''}`} title={cloudTooltip}>
              <span className="cloud-radar-wrap" aria-hidden="true">
                <span className="cloud-radar-ring" />
                <span className="cloud-dot" />
              </span>
              <Cloud size={13} />
              <span>{cloudMode === 'cloud' ? 'Live Cloud (Supabase + MongoDB Atlas)' : 'Cloud Emulator'}</span>
            </span>

            {user && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <div className="btn btn-secondary btn-sm" style={{ cursor: 'default' }} title={user.email}>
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
