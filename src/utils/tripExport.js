export function downloadCalendarIcs(reservation) {
  const startStamp = String(reservation.checkInDate || '').replace(/-/g, '');
  const endStamp = String(reservation.checkOutDate || '').replace(/-/g, '');
  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//AetherStay Cloud//Smart Hotel Reservation//EN',
    'BEGIN:VEVENT',
    `UID:${reservation.reservationId}@aetherstay.cloud`,
    `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').split('.')[0]}Z`,
    `DTSTART;VALUE=DATE:${startStamp}`,
    `DTEND;VALUE=DATE:${endStamp}`,
    `SUMMARY:AetherStay Stay - ${reservation.hotelName} (${reservation.roomId})`,
    `DESCRIPTION:Reservation ${reservation.reservationId} | ${reservation.roomType} | Total ₹${Number(reservation.totalAmount).toFixed(2)}`,
    `LOCATION:${reservation.hotelName}`,
    'END:VEVENT',
    'END:VCALENDAR'
  ].join('\r\n');

  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${reservation.reservationId}.ics`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function buildShareableTripSummary(reservation) {
  const perGuest = Number(reservation.totalAmount || 0) / Math.max(1, Number(reservation.guestsCount || 1));
  return [
    `AetherStay Cloud Stay Confirmation (${reservation.reservationId})`,
    `Property: ${reservation.hotelName} (${reservation.hotelId})`,
    `Room: ${reservation.roomId} — ${reservation.roomType}`,
    `Dates: ${reservation.checkInDate} to ${reservation.checkOutDate} (${reservation.nights} nights)`,
    `Guests: ${reservation.guestsCount} | Total: ₹${Number(reservation.totalAmount).toFixed(2)} (~₹${perGuest.toFixed(2)}/guest)`
  ].join('\n');
}
