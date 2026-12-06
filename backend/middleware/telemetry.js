export function telemetryMiddleware(getStore) {
  return (req, res, next) => {
    const start = performance.now();
    res.on('finish', () => {
      const latencyMs = Math.max(1, Math.round(performance.now() - start));
      const store = getStore();
      const rawEndpoint = `${req.baseUrl || ''}${req.path || ''}` || req.originalUrl;
      const endpoint = rawEndpoint.split('?')[0].slice(0, 120);
      const rawHotelId = req.query?.hotelId || req.body?.hotelId || req.params?.hotelId || null;
      const hotelId = typeof rawHotelId === 'string' && rawHotelId !== 'ALL' ? rawHotelId.slice(0, 48) : null;

      let dataLayer = 'hybrid';
      if (endpoint.includes('/rooms')) {
        dataLayer = req.method === 'GET' ? 'hybrid' : 'mongodb';
      } else if (endpoint.includes('/reservations') || endpoint.includes('/waitlist') || endpoint.includes('/audit')) {
        dataLayer = 'supabase';
      }

      store.recordTelemetry({
        endpoint,
        method: req.method,
        statusCode: res.statusCode,
        latencyMs,
        hotelId,
        dataLayer,
        createdAt: new Date().toISOString()
      }).catch(() => {});
    });
    next();
  };
}
