export function isPartnerRole(role) {
  return role === 'admin' || role === 'staff';
}

export function getPersonaBadgeLabel(role) {
  return isPartnerRole(role) ? 'Hotel Partner' : 'Traveler';
}

export function getDefaultRouteForRole(role) {
  if (!role) return '/auth';
  return isPartnerRole(role) ? '/operations' : '/dashboard';
}

export function resolvePersonaRoute(role, pathname = '/', search = '') {
  if (!role) {
    return pathname === '/auth' ? null : '/auth';
  }

  if (isPartnerRole(role)) {
    if (pathname === '/operations' || pathname === '/analytics') {
      return null;
    }
    return '/operations';
  }

  if (pathname === '/dashboard' || pathname === '/my-stays') {
    return null;
  }
  if (pathname === '/bookings') {
    return '/my-stays';
  }
  if (pathname === '/rooms') {
    return `/dashboard${search || ''}`;
  }
  return '/dashboard';
}

export function getNavLinksForRole(role, pathname, search = '', waitlistNotifiedCount = 0) {
  const params = new URLSearchParams(search || '');
  const activeOpTab = params.get('tab') || 'properties';

  if (isPartnerRole(role)) {
    return [
      {
        id: 'properties',
        path: '/operations?tab=properties',
        label: 'My Properties & Rooms',
        active: pathname === '/operations' && activeOpTab !== 'frontdesk'
      },
      {
        id: 'frontdesk',
        path: '/operations?tab=frontdesk',
        label: 'Front Desk & Maintenance',
        active: pathname === '/operations' && activeOpTab === 'frontdesk'
      },
      {
        id: 'analytics',
        path: '/analytics',
        label: 'Guest Radar & Yield',
        active: pathname === '/analytics'
      }
    ];
  }

  return [
    {
      id: 'explore',
      path: '/dashboard',
      label: 'Explore & AI Concierge',
      active: pathname === '/dashboard' || pathname === '/rooms' || pathname === '/'
    },
    {
      id: 'mystays',
      path: '/my-stays',
      label: 'My Stays & Express Pass',
      badge: waitlistNotifiedCount,
      active: pathname === '/my-stays' || pathname === '/bookings'
    }
  ];
}
