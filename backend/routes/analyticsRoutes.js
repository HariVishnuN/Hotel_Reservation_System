import { Router } from 'express';
import { getDataStore } from '../store/index.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import { buildAnalyticsReport } from '../services/hotelAnalyticsService.js';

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
    const report = await buildAnalyticsReport({ store, hotelId });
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

    const [report, reservations] = await Promise.all([
      buildAnalyticsReport({ store, hotelId }),
      store.listReservations({ hotelId })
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
    const logs = await store.listAuditLogs({ hotelId, action, limit });
    return res.json({ logs });
  } catch (err) {
    return next(err);
  }
});
