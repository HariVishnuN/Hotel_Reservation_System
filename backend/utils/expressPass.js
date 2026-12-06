import crypto from 'node:crypto';
import { config } from '../config/env.js';

function getPassSecret() {
  if (!globalThis.__aetherPassSecret) {
    globalThis.__aetherPassSecret =
      (process.env.EXPRESS_PASS_SECRET || '').trim() ||
      (process.env.EMULATOR_SESSION_SECRET || '').trim() ||
      (config.supabase?.serviceRoleKey || '').trim() ||
      crypto.randomBytes(32).toString('hex');
  }
  return globalThis.__aetherPassSecret;
}

export function buildExpressPassCode(reservationId) {
  const clean = String(reservationId || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  return `AST-${clean.slice(-6).padStart(6, '0')}`;
}

export function signExpressPassToken({ reservationId, hotelId, code, checkOutDate }) {
  const expMs = checkOutDate
    ? Date.parse(`${checkOutDate}T23:59:59Z`)
    : Date.now() + 86400000 * 30;
  const payload = {
    v: 1,
    r: String(reservationId || ''),
    h: String(hotelId || ''),
    c: String(code || buildExpressPassCode(reservationId)),
    exp: Number.isFinite(expMs) ? expMs : Date.now() + 86400000 * 30
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getPassSecret()).update(encoded).digest('base64url');
  return `AST1.${encoded}.${sig}`;
}

export function verifyExpressPassToken(token) {
  if (!token || typeof token !== 'string') {
    return { valid: false, reason: 'MISSING_TOKEN' };
  }
  const parts = token.trim().split('.');
  if (parts.length !== 3 || parts[0] !== 'AST1') {
    return { valid: false, reason: 'MALFORMED_TOKEN' };
  }
  const [, encoded, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', getPassSecret()).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return { valid: false, reason: 'INVALID_SIGNATURE' };
  }
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!payload?.r || !payload?.c) {
      return { valid: false, reason: 'INVALID_PAYLOAD' };
    }
    if (payload.exp && Date.now() > payload.exp) {
      return { valid: false, reason: 'TOKEN_EXPIRED', payload };
    }
    return { valid: true, payload };
  } catch {
    return { valid: false, reason: 'MALFORMED_PAYLOAD' };
  }
}

export function computePassStatus(reservation, override = null) {
  const status = reservation?.bookingStatus;
  if (status === 'Cancelled') return 'Cancelled';
  const merged = { ...(reservation?.expressCheckIn || {}), ...(override || {}) };
  if (status === 'CheckedOut' || Boolean(merged.passVerifiedAt)) return 'Used';
  if (reservation?.checkOutDate) {
    const endOfStayMs = Date.parse(`${reservation.checkOutDate}T23:59:59Z`);
    if (Number.isFinite(endOfStayMs) && Date.now() > endOfStayMs) {
      return 'Expired';
    }
  }
  return 'Valid';
}

export function computeRoomReadiness(room, reservation) {
  if (reservation?.bookingStatus === 'CheckedIn') {
    return 'READY';
  }
  if (!room) {
    return 'PREPARING';
  }
  const hk = room.housekeepingStatus || 'Clean';
  if (room.roomStatus !== 'Maintenance' && (hk === 'Clean' || hk === 'Inspected')) {
    return 'READY';
  }
  return 'PREPARING';
}

export function buildExpressCheckIn(reservation, room, override = null) {
  const existing = reservation?.expressCheckIn || {};
  const code = buildExpressPassCode(reservation?.reservationId);
  const passStatus = computePassStatus(reservation, override);
  const qrToken =
    override?.qrToken ||
    existing.qrToken ||
    signExpressPassToken({
      reservationId: reservation?.reservationId,
      hotelId: reservation?.hotelId,
      code,
      checkOutDate: reservation?.checkOutDate
    });
  return {
    code,
    qrToken,
    passStatus,
    arrivalWindow: override?.arrivalWindow || existing.arrivalWindow || '14:00 - 16:00',
    idVerified: override?.idVerified ?? existing.idVerified ?? true,
    roomReadiness: computeRoomReadiness(room, reservation),
    housekeepingStatus: room?.housekeepingStatus || 'Clean',
    passVerifiedAt: override?.passVerifiedAt || existing.passVerifiedAt || null,
    passVerifiedBy: override?.passVerifiedBy || existing.passVerifiedBy || null
  };
}
