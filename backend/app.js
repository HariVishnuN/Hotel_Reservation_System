import express from 'express';
import cors from 'cors';
import { config } from './config/env.js';
import { getDataStore } from './store/index.js';
import { createRateLimiter, getRateLimitStats } from './middleware/rateLimiter.js';
import { telemetryMiddleware } from './middleware/telemetry.js';
import { AppError, sendError } from './utils/errors.js';
import { authRouter } from './routes/authRoutes.js';
import { hotelRouter } from './routes/hotelRoutes.js';
import { roomRouter } from './routes/roomRoutes.js';
import { reservationRouter } from './routes/reservationRoutes.js';
import { waitlistRouter } from './routes/waitlistRoutes.js';
import { savedStaysRouter } from './routes/savedStaysRoutes.js';
import { analyticsRouter } from './routes/analyticsRoutes.js';
import { conciergeRouter } from './routes/conciergeRoutes.js';

function isOriginAllowed(origin) {
  if (!origin) return true;
  const normalized = origin.replace(/\/+$/, '');
  return (
    config.allowedOrigins.includes(normalized) ||
    normalized.endsWith('.vercel.app') ||
    config.nodeEnv !== 'production'
  );
}

export function createApp() {
  const app = express();

  const corsOptions = {
    origin(origin, callback) {
      if (isOriginAllowed(origin)) {
        return callback(null, true);
      }
      return callback(new AppError(403, 'Origin not allowed by CORS policy.', 'CORS_FORBIDDEN'));
    },
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Idempotency-Key', 'X-Request-Id'],
    exposedHeaders: ['X-RateLimit-Limit', 'X-RateLimit-Remaining', 'X-RateLimit-Reset', 'Retry-After'],
    credentials: true,
    optionsSuccessStatus: 204
  };

  app.use(cors(corsOptions));
  app.options('*', cors(corsOptions));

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
    return sendError(
      res,
      404,
      'ROUTE_NOT_FOUND',
      `Cloud Function route ${req.method} ${req.originalUrl} not found.`
    );
  });

  app.use((err, req, res, _next) => {
    const reqOrigin = req.headers?.origin;
    if (reqOrigin && isOriginAllowed(reqOrigin) && !res.getHeader('Access-Control-Allow-Origin')) {
      res.setHeader('Access-Control-Allow-Origin', reqOrigin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
    }
    if (err instanceof AppError) {
      return sendError(res, err.statusCode, err.code, err.message, err.details);
    }
    if (err?.type === 'entity.parse.failed') {
      return sendError(res, 400, 'INVALID_JSON', 'Malformed JSON request body.');
    }
    console.error('Unhandled API Error:', err?.message || err);
    return sendError(res, 500, 'INTERNAL_ERROR', 'Internal cloud server error.');
  });

  return app;
}
