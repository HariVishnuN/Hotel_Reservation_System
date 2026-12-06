export function buildExpressPassCode(reservationId) {
  const clean = String(reservationId || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  return `AST-${clean.slice(-6).padStart(6, '0')}`;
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
  return {
    code: buildExpressPassCode(reservation?.reservationId),
    arrivalWindow: override?.arrivalWindow || existing.arrivalWindow || '14:00 - 16:00',
    idVerified: override?.idVerified ?? existing.idVerified ?? true,
    roomReadiness: computeRoomReadiness(room, reservation),
    housekeepingStatus: room?.housekeepingStatus || 'Clean',
    passVerifiedAt: override?.passVerifiedAt || existing.passVerifiedAt || null,
    passVerifiedBy: override?.passVerifiedBy || existing.passVerifiedBy || null
  };
}
