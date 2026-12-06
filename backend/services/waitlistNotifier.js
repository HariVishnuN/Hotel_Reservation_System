import { config } from '../config/env.js';

export async function dispatchWaitlistWebhook(entry, context) {
  const payload = {
    event: 'waitlist.promoted',
    promotionStatus: 'promoted',
    waitlistId: entry.waitlistId,
    hotelId: entry.hotelId,
    roomId: context.roomId,
    roomType: entry.roomType || context.roomType,
    guestName: entry.guestName,
    guestEmail: entry.guestEmail,
    checkInDate: entry.checkInDate,
    checkOutDate: entry.checkOutDate,
    triggeredBy: context.triggerAction,
    promotedAt: context.promotedAt,
    holdExpiresAt: context.holdExpiresAt,
    notifiedAt: context.promotedAt || new Date().toISOString()
  };

  if (config.waitlistWebhookUrl) {
    try {
      await fetch(config.waitlistWebhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(4000)
      });
      return { ...payload, deliveryStatus: 'webhook_dispatched' };
    } catch (err) {
      return { ...payload, deliveryStatus: 'webhook_failed', webhookError: err.message };
    }
  }

  return { ...payload, deliveryStatus: 'in_app_promoted' };
}
