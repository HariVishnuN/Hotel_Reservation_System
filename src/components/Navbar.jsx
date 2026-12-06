import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  BedDouble,
  Building2,
  CalendarCheck2,
  Cloud,
  LayoutDashboard,
  LogOut,
  Menu,
  ShieldCheck,
  User,
  Wrench,
  X
} from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import { useAuth } from '../context/AuthContext.jsx';
import { useRouter } from '../router/RouterContext.jsx';
import { getDefaultRouteForRole, getNavLinksForRole, getPersonaBadgeLabel, isPartnerRole } from '../utils/personaRouting.js';

const NAV_ICON_MAP = {
  properties: Building2,
  frontdesk: Wrench,
  analytics: Activity,
  explore: LayoutDashboard,
  mystays: CalendarCheck2
};

export function Navbar({ waitlistNotifiedCount }) {
  const { user, cloudMode, cloudHealth, logout } = useAuth();
  const { pathname, search, navigate } = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const drawerRef = useRef(null);
  const menuButtonRef = useRef(null);

  const isPartner = isPartnerRole(user?.role);
  const personaBadge = getPersonaBadgeLabel(user?.role);
  const navItems = getNavLinksForRole(user?.role, pathname, search, waitlistNotifiedCount);

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname, search]);

  useEffect(() => {
    if (!mobileOpen) return undefined;
    const container = drawerRef.current;
    const focusables = container?.querySelectorAll('button, [href], input, select, [tabindex]:not([tabindex="-1"])');
    const first = focusables?.[0];
    const last = focusables?.[focusables.length - 1];
    first?.focus();

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setMobileOpen(false);
        menuButtonRef.current?.focus();
        return;
      }
      if (e.key === 'Tab' && focusables?.length) {
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mobileOpen]);

  const handleSignOut = () => {
    setMobileOpen(false);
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
          <button
            type="button"
            className="brand"
            onClick={() => navigate(getDefaultRouteForRole(user?.role))}
          >
            <div className="brand-mark">
              <Building2 size={21} />
            </div>
            <div>
              <div className="brand-title">AetherStay Cloud</div>
              <div className="brand-sub">Smart Hybrid Hospitality SaaS</div>
            </div>
          </button>

          <nav className="nav-tabs desktop-only-nav" aria-label="Primary navigation">
            {navItems.map((item) => {
              const Icon = NAV_ICON_MAP[item.id] || BedDouble;
              return (
                <button
                  key={item.id}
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
              <span>{cloudMode === 'cloud' ? 'Live Cloud' : 'Emulator'}</span>
            </span>

            {user && (
              <div className="desktop-only-actions" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <div className="btn btn-secondary btn-sm" style={{ cursor: 'default' }} title={user.email}>
                  {isPartner ? <ShieldCheck size={15} color="#0f766e" /> : <User size={15} color="#0284c7" />}
                  <span>{user.fullName.split(' ')[0]}</span>
                  <span
                    style={{
                      fontSize: '0.68rem',
                      fontWeight: 700,
                      padding: '2px 8px',
                      borderRadius: '999px',
                      background: isPartner ? 'var(--bg-teal-soft)' : 'var(--bg-sky-soft)',
                      color: isPartner ? 'var(--accent-teal-hover)' : 'var(--accent-sky-hover)'
                    }}
                  >
                    {personaBadge}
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

            <button
              ref={menuButtonRef}
              type="button"
              className="btn btn-secondary btn-sm mobile-menu-btn"
              aria-label="Open navigation menu"
              aria-expanded={mobileOpen}
              aria-controls="mobile-nav-drawer"
              onClick={() => setMobileOpen(true)}
            >
              <Menu size={17} />
            </button>
          </div>
        </div>
      </header>

      <AnimatePresence>
        {mobileOpen && (
          <motion.div
            className="mobile-nav-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                setMobileOpen(false);
                menuButtonRef.current?.focus();
              }
            }}
          >
            <motion.nav
              ref={drawerRef}
              id="mobile-nav-drawer"
              className="mobile-nav-drawer"
              role="dialog"
              aria-modal="true"
              aria-label="Mobile navigation menu"
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ type: 'spring', stiffness: 360, damping: 32 }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
                <div>
                  <strong style={{ fontSize: '1.05rem' }}>AetherStay Cloud</strong>
                  <div style={{ fontSize: '0.76rem', color: 'var(--accent-teal)', fontWeight: 700 }}>{personaBadge}</div>
                </div>
                <button
                  type="button"
                  className="icon-pill-btn"
                  aria-label="Close navigation menu"
                  onClick={() => {
                    setMobileOpen(false);
                    menuButtonRef.current?.focus();
                  }}
                >
                  <X size={16} />
                </button>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', flex: 1 }}>
                {navItems.map((item) => {
                  const Icon = NAV_ICON_MAP[item.id] || BedDouble;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`btn ${item.active ? 'btn-primary' : 'btn-secondary'}`}
                      style={{ justifyContent: 'flex-start' }}
                      onClick={() => navigate(item.path)}
                    >
                      <Icon size={16} />
                      <span>{item.label}</span>
                      {item.badge > 0 && <span className="badge-count">{item.badge}</span>}
                    </button>
                  );
                })}
              </div>

              {user && (
                <div style={{ borderTop: '1px solid var(--border-light)', paddingTop: '14px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                    Signed in as <strong>{user.fullName}</strong> ({personaBadge})
                  </div>
                  <button type="button" className="btn btn-danger-soft" onClick={handleSignOut}>
                    <LogOut size={15} />
                    <span>Sign Out</span>
                  </button>
                </div>
              )}
            </motion.nav>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
