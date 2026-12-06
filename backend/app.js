import express from 'express';
import cors from 'cors';
import { config } from './config/env.js';
import { getDataStore } from './store/index.js';
import { createRateLimiter, getRateLimitStats } from './middleware/rateLimiter.js';
import { telemetryMiddleware } from './middleware/telemetry.js';
import { AppError } from './utils/errors.js';
import { authRouter } from './routes/authRoutes.js';
import { hotelRouter } from './routes/hotelRoutes.js';
import { roomRouter } from './routes/roomRoutes.js';
import { reservationRouter } from './routes/reservationRoutes.js';
import { waitlistRouter } from './routes/waitlistRoutes.js';
import { savedStaysRouter } from './routes/savedStaysRoutes.js';
import { analyticsRouter } from './routes/analyticsRoutes.js';
import { conciergeRouter } from './routes/conciergeRoutes.js';

export function createApp() {
  const app = express();

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) return callback(null, true);
        const normalized = origin.replace(/\/+$/, '');
        if (
          config.allowedOrigins.includes(normalized) ||
          normalized.endsWith('.vercel.app') ||
          config.nodeEnv !== 'production'
        ) {
          return callback(null, true);
        }
        return callback(new AppError(403, 'Origin not allowed by CORS policy.', 'CORS_FORBIDDEN'));
      },
      methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
      credentials: true
    })
  );

  app.use(express.json({ limit: '1mb' }));
  app.use('/api', createRateLimiter({ keyPrefix: 'api' }));
  app.use('/api', telemetryMiddleware(getDataStore));

  app.get('/api/health', async (req, res, next) => {
    try {
      const store = getDataStore();
      const health = await store.healthCheck();
      return res.json({
        status: 'ok',
        service: 'aetherstay-cloud-gateway',
        region: config.cloudRegion,
        uptimeSeconds: Math.round(process.uptime()),
        timestamp: new Date().toISOString(),
        dynamicPricingEnabled: config.enableDynamicPricing,
        rateLimit: getRateLimitStats(),
        ...health
      });
    } catch (err) {
      return next(err);
    }
  });

  app.use('/api/auth', authRouter);
  app.use('/api/hotels', hotelRouter);
  app.use('/api/rooms', roomRouter);
  app.use('/api/reservations', reservationRouter);
  app.use('/api/waitlist', waitlistRouter);
  app.use('/api/saved-stays', savedStaysRouter);
  app.use('/api/concierge', conciergeRouter);
  app.use('/api', analyticsRouter);

  app.use('/api', (req, res) => {
    res.status(404).json({
      error: `Cloud Function route ${req.method} ${req.originalUrl} not found.`,
      code: 'ROUTE_NOT_FOUND'
    });
  });

  app.use((err, req, res, _next) => {
    if (err instanceof AppError) {
      return res.status(err.statusCode).json({
        error: err.message,
        code: err.code,
        ...(err.details ? { details: err.details } : {})
      });
    }
    if (err?.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Malformed JSON request body.', code: 'INVALID_JSON' });
    }
    console.error('Unhandled API Error:', err);
    return res.status(500).json({
      error: 'Internal cloud server error.',
      code: 'INTERNAL_ERROR'
    });
  });

  return app;
}
