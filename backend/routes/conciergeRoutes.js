import { Router } from 'express';
import { getDataStore } from '../store/index.js';
import { authenticate } from '../middleware/auth.js';
import { calculateNights } from '../utils/dates.js';
import { recommendStays } from '../services/stayConcierge.js';
import { conciergeRecommendSchema } from '../validators/schemas.js';

export const conciergeRouter = Router();

conciergeRouter.post('/recommend', authenticate({ optional: true }), async (req, res, next) => {
  try {
    const parsed = conciergeRecommendSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid concierge query payload.', details: parsed.error.flatten() });
    }

    const input = parsed.data;
    if ((input.checkIn && !input.checkOut) || (!input.checkIn && input.checkOut)) {
      return res.status(400).json({ error: 'Provide both checkIn and checkOut dates together.' });
    }
    if (input.checkIn && input.checkOut) {
      const nights = calculateNights(input.checkIn, input.checkOut);
      if (nights <= 0) {
        return res.status(400).json({ error: 'checkOut date must be after checkIn date.' });
      }
      if (nights > 60) {
        return res.status(400).json({ error: 'Maximum online booking window is 60 nights.' });
      }
    }

    const store = getDataStore();
    const result = await recommendStays({
      store,
      query: input.query,
      checkIn: input.checkIn,
      checkOut: input.checkOut,
      guests: input.guests
    });

    const topMatches = (result.recommendations || []).slice(0, 3);
    await Promise.all(
      topMatches.map((match) =>
        store
          .recordActivityEvent?.({
            hotelId: match.hotelId,
            ownerId: match.ownerId,
            roomId: match.roomId,
            roomNumber: match.roomId,
            guestId: req.user?.id || '',
            guestName: req.user?.fullName || 'Concierge Explorer',
            guestEmail: req.user?.email || '',
            eventType: 'CONCIERGE_MATCHED',
            summary: `AI Concierge ${match.matchScore}% match (${match.roomType} · "${input.query.slice(0, 48)}")`,
            amount: match.effectivePricePerNight
          })
          .catch(() => {})
      )
    );

    return res.json(result);
  } catch (err) {
    return next(err);
  }
});
