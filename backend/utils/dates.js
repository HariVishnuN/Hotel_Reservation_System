export function isValidIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) {
    return false;
  }
  return date.toISOString().slice(0, 10) === value;
}

export function calculateNights(checkInDate, checkOutDate) {
  if (!isValidIsoDate(checkInDate) || !isValidIsoDate(checkOutDate)) {
    return 0;
  }
  const startMs = Date.parse(`${checkInDate}T00:00:00.000Z`);
  const endMs = Date.parse(`${checkOutDate}T00:00:00.000Z`);
  return Math.round((endMs - startMs) / 86400000);
}

export function datesOverlap(startA, endA, startB, endB) {
  return startA < endB && endA > startB;
}

export function addDaysIso(isoDate, days) {
  const date = new Date(`${isoDate}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function todayIsoUtc() {
  return new Date().toISOString().slice(0, 10);
}
