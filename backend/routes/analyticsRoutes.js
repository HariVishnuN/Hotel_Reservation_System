import { Router } from 'express';
import { getDataStore } from '../store/index.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import { buildAnalyticsReport } from '../services/hotelAnalyticsService.js';
import { resolveAdminHotelScope } from '../utils/ownership.js';
import { sendError } from '../utils/errors.js';
import { activityQuerySchema } from '../validators/schemas.js';

export const analyticsRouter = Router();

function escapeCsv(value) {
  const str = String(value ?? '');
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

analyticsRouter.get('/analytics', authenticate(), requireRole('staff', 'admin'), async (req, res, next) => {
  try {
    const store = getDataStore();
    const hotelId = typeof req.query.hotelId === 'string' ? req.query.hotelId : 'ALL';
    const scopeInfo = await resolveAdminHotelScope(store, req.user, hotelId);
    const report = await buildAnalyticsReport({
      store,
      hotelId,
      hotelIds: scopeInfo.isAdminScoped ? scopeInfo.hotelIds : null
    });
    return res.json(report);
  } catch (err) {
    return next(err);
  }
});

analyticsRouter.get('/analytics/export', authenticate(), requireRole('staff', 'admin'), async (req, res, next) => {
  try {
    const store = getDataStore();
    const hotelId = typeof req.query.hotelId === 'string' ? req.query.hotelId : 'ALL';
    const format = (req.query.format || 'csv').toString().toLowerCase();
    const scopeInfo = await resolveAdminHotelScope(store, req.user, hotelId);

    const [report, reservations] = await Promise.all([
      buildAnalyticsReport({ store, hotelId, hotelIds: scopeInfo.isAdminScoped ? scopeInfo.hotelIds : null }),
      store.listReservations({
        hotelId,
        hotelIds: scopeInfo.isAdminScoped ? scopeInfo.hotelIds : undefined
      })
    ]);

    await store.appendAuditLog({
      actorId: req.user.id,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: 'REPORT_EXPORTED',
      entityType: 'analytics',
      entityId: `${hotelId}:${format}`,
      hotelId: hotelId === 'ALL' ? null : hotelId,
      metadata: { format, reservationsCount: reservations.length },
      ipAddress: req.ip
    });

    if (format === 'json') {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="aetherstay-report-${hotelId.toLowerCase()}.json"`);
      return res.send(JSON.stringify({ exportedAt: new Date().toISOString(), report, reservations }, null, 2));
    }

    const headers = [
      'reservationId',
      'hotelId',
      'roomId',
      'roomType',
      'guestName',
      'guestEmail',
      'checkInDate',
      'checkOutDate',
      'nights',
      'basePricePerNight',
      'effectivePricePerNight',
      'dynamicPricingLabel',
      'roomSubtotal',
      'taxesAndFees',
      'totalAmount',
      'bookingStatus'
    ];

    const lines = [headers.join(',')];
    for (const row of reservations) {
      lines.push(headers.map((h) => escapeCsv(row[h])).join(','));
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="aetherstay-reservations-${hotelId.toLowerCase()}.csv"`);
    return res.send(lines.join('\n'));
  } catch (err) {
    return next(err);
  }
});

analyticsRouter.get('/audit-logs', authenticate(), requireRole('staff', 'admin'), async (req, res, next) => {
  try {
    const store = getDataStore();
    const hotelId = typeof req.query.hotelId === 'string' ? req.query.hotelId : 'ALL';
    const action = typeof req.query.action === 'string' ? req.query.action : 'ALL';
    const limit = req.query.limit ? Number(req.query.limit) : 60;
    const scopeInfo = await resolveAdminHotelScope(store, req.user, hotelId);
    const logs = await store.listAuditLogs({
      hotelId,
      hotelIds: scopeInfo.isAdminScoped ? scopeInfo.hotelIds : undefined,
      action,
      limit
    });
    return res.json({ logs });
  } catch (err) {
    return next(err);
  }
});

analyticsRouter.get('/admin/activity', authenticate(), requireRole('staff', 'admin'), async (req, res, next) => {
  try {
    const parsed = activityQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return sendError(res, 400, 'INVALID_ACTIVITY_QUERY', 'Invalid activity query parameters.', parsed.error.flatten());
    }

    const store = getDataStore();
    const hotelId = parsed.data.hotelId || 'ALL';
    const scopeInfo = await resolveAdminHotelScope(store, req.user, hotelId);
    const limit = parsed.data.limit || 50;
    const offset = parsed.data.offset || 0;

    const baseFilter = {
      ownerId: scopeInfo.isAdminScoped ? req.user.id : undefined,
      hotelIds: scopeInfo.isAdminScoped ? scopeInfo.hotelIds : undefined,
      hotelId,
      from: parsed.data.from,
      to: parsed.data.to
    };

    const [events, allFilteredEvents, funnelEvents] = await Promise.all([
      store.listActivityEvents({
        ...baseFilter,
        eventType: parsed.data.eventType || 'ALL',
        offset,
        limit
      }),
      store.listActivityEvents({
        ...baseFilter,
        eventType: parsed.data.eventType || 'ALL',
        offset: 0,
        limit: 200
      }),
      store.listActivityEvents({
        ...baseFilter,
        offset: 0,
        limit: 200
      })
    ]);

    const funnel = {
      views: funnelEvents.filter((e) => e.eventType === 'ROOM_VIEWED' || e.eventType === 'HOTEL_VIEWED').length,
      conciergeMatches: funnelEvents.filter((e) => e.eventType === 'CONCIERGE_MATCHED').length,
      bookings: funnelEvents.filter((e) => e.eventType === 'BOOKING_CREATED').length,
      checkIns: funnelEvents.filter((e) => e.eventType === 'EXPRESS_CHECKIN_VERIFIED').length,
      waitlistJoined: funnelEvents.filter((e) => e.eventType === 'WAITLIST_JOINED').length,
      waitlistPromoted: funnelEvents.filter((e) => e.eventType === 'WAITLIST_PROMOTED').length,
      waitlistClaimed: funnelEvents.filter((e) => e.eventType === 'WAITLIST_CLAIMED').length
    };

    return res.json({
      events,
      total: allFilteredEvents.length,
      offset,
      limit,
      lastUpdatedAt: new Date().toISOString(),
      funnel,
      ownedHotelsCount: scopeInfo.ownedHotels ? scopeInfo.ownedHotels.length : null
    });
  } catch (err) {
    return next(err);
  }
});
