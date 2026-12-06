import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  getDefaultRouteForRole,
  getNavLinksForRole,
  getPersonaBadgeLabel,
  isPartnerRole,
  resolvePersonaRoute
} from '../src/utils/personaRouting.js';
import {
  deriveBoundaryErrorState,
  displayHousekeepingStatus,
  formatInr,
  validateHotelForm,
  validateRoomForm,
  validateYieldRules
} from '../src/utils/formatting.js';
import { extractErrorMessage } from '../src/services/apiClient.js';

describe('AetherStay Cloud Frontend Persona Routing, Validation & Resilience Suite', () => {
  it('enforces strict role-based redirects without cross-persona route access', () => {
    assert.equal(getDefaultRouteForRole('admin'), '/operations');
    assert.equal(getDefaultRouteForRole('guest'), '/dashboard');
    assert.equal(getPersonaBadgeLabel('admin'), 'Hotel Partner');
    assert.equal(getPersonaBadgeLabel('guest'), 'Traveler');
    assert.equal(isPartnerRole('admin'), true);
    assert.equal(isPartnerRole('guest'), false);

    assert.equal(resolvePersonaRoute(null, '/operations'), '/auth');
    assert.equal(resolvePersonaRoute('admin', '/'), '/operations');
    assert.equal(resolvePersonaRoute('admin', '/dashboard'), '/operations');
    assert.equal(resolvePersonaRoute('admin', '/my-stays'), '/operations');
    assert.equal(resolvePersonaRoute('admin', '/operations'), null);
    assert.equal(resolvePersonaRoute('admin', '/analytics'), null);

    assert.equal(resolvePersonaRoute('guest', '/'), '/dashboard');
    assert.equal(resolvePersonaRoute('guest', '/operations'), '/dashboard');
    assert.equal(resolvePersonaRoute('guest', '/analytics'), '/dashboard');
    assert.equal(resolvePersonaRoute('guest', '/bookings'), '/my-stays');
    assert.equal(resolvePersonaRoute('guest', '/rooms', '?zone=South'), '/dashboard?zone=South');
    assert.equal(resolvePersonaRoute('guest', '/dashboard'), null);
    assert.equal(resolvePersonaRoute('guest', '/my-stays'), null);
  });

  it('builds strictly separated navigation menus per persona', () => {
    const partnerLinks = getNavLinksForRole('admin', '/operations', '?tab=frontdesk', 2);
    assert.equal(partnerLinks.length, 3);
    assert.deepEqual(
      partnerLinks.map((l) => l.label),
      ['My Properties & Rooms', 'Front Desk & Maintenance', 'Guest Radar & Yield']
    );
    assert.equal(partnerLinks[1].active, true);
    assert.ok(!partnerLinks.some((l) => l.path === '/dashboard' || l.path === '/my-stays'));

    const travelerLinks = getNavLinksForRole('guest', '/my-stays', '', 3);
    assert.equal(travelerLinks.length, 2);
    assert.deepEqual(travelerLinks.map((l) => l.label), ['Explore & AI Concierge', 'My Stays & Express Pass']);
    assert.equal(travelerLinks[1].badge, 3);
    assert.ok(!travelerLinks.some((l) => l.path === '/operations' || l.path === '/analytics'));
  });

  it('normalizes standardized backend error envelopes and INR formatting', () => {
    const std = extractErrorMessage({ error: { code: 'ROOM_UNDER_MAINTENANCE', message: 'Maintenance blocked' } }, 409);
    assert.equal(std.code, 'ROOM_UNDER_MAINTENANCE');
    assert.equal(std.message, 'Maintenance blocked');

    const legacy = extractErrorMessage({ error: 'Legacy error', code: 'LEGACY' }, 400);
    assert.equal(legacy.code, 'LEGACY');
    assert.equal(legacy.message, 'Legacy error');

    assert.equal(formatInr(4500), '₹4,500');
    assert.equal(displayHousekeepingStatus('Dirty'), 'Needs Cleaning');
    assert.equal(displayHousekeepingStatus('In Progress'), 'Needs Cleaning');
    assert.equal(displayHousekeepingStatus('Inspected'), 'Inspected');
  });

  it('validates hotel, room, and yield forms accurately', () => {
    const badHotel = validateHotelForm({ name: 'A', city: '', address: '12', description: 'ok', heroImageUrl: 'ftp://bad' });
    assert.ok(badHotel.name && badHotel.city && badHotel.address && badHotel.description && badHotel.heroImageUrl);

    const badRoom = validateRoomForm({ hotelId: '', roomId: '1', title: 'Hi', description: 'No', pricePerNight: 5, roomCapacity: 99 });
    assert.ok(badRoom.hotelId && badRoom.roomId && badRoom.pricePerNight && badRoom.roomCapacity);

    const badYield = validateYieldRules({
      highOccupancyThreshold: 50,
      lowOccupancyThreshold: 60,
      surgePercent: 10,
      discountPercent: 10,
      minPriceGuard: 4000,
      maxPriceGuard: 3000
    });
    assert.ok(badYield.lowOccupancyThreshold && badYield.maxPriceGuard);
  });

  it('includes global ErrorBoundary state recovery and accessible mobile drawer keyboard handling', () => {
    const derived = deriveBoundaryErrorState(new Error('Render crash'));
    assert.deepEqual(derived, { hasError: true, message: 'Render crash' });

    const boundarySrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/ErrorBoundary.jsx'), 'utf8');
    assert.match(boundarySrc, /getDerivedStateFromError/);
    assert.match(boundarySrc, /role="alert"/);

    const navbarSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/Navbar.jsx'), 'utf8');
    assert.match(navbarSrc, /aria-expanded/);
    assert.match(navbarSrc, /aria-controls="mobile-nav-drawer"/);
    assert.match(navbarSrc, /e\.key === 'Escape'/);
    assert.match(navbarSrc, /e\.key === 'Tab'/);

    const clientSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/services/apiClient.js'), 'utf8');
    assert.match(clientSrc, /DEFAULT_TIMEOUT_MS = 55000/);
    assert.match(clientSrc, /GATEWAY_TIMEOUT/);
    assert.match(clientSrc, /BROWSER_OFFLINE/);
  });
});
