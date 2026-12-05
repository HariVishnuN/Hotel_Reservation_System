export function computeLoyaltySummary(reservations = []) {
  const completed = reservations.filter((r) => r.bookingStatus === 'CheckedOut');
  const active = reservations.filter(
    (r) => r.bookingStatus === 'Confirmed' || r.bookingStatus === 'CheckedIn'
  );

  const earnedPoints = completed.reduce(
    (sum, r) => sum + 250 + Math.round(Number(r.totalAmount || 0)),
    0
  );
  const pendingPoints = active.reduce(
    (sum, r) => sum + 150 + Math.round(Number(r.totalAmount || 0) * 0.5),
    0
  );

  let tier = 'Cloud Explorer';
  let nextTier = 'Teal Silver';
  let nextThreshold = 500;
  let perks = ['Priority waitlist alerts', 'Free digital stay passes'];

  if (earnedPoints >= 1500) {
    tier = 'Azure Gold';
    nextTier = null;
    nextThreshold = 1500;
    perks = ['10% member rate perk', 'Priority early check-in', 'Complimentary breakfast upgrade', 'Priority waitlist alerts'];
  } else if (earnedPoints >= 500) {
    tier = 'Teal Silver';
    nextTier = 'Azure Gold';
    nextThreshold = 1500;
    perks = ['5% member rate perk', 'Late checkout request priority', 'Priority waitlist alerts'];
  }

  return {
    points: earnedPoints,
    pendingPoints,
    tier,
    nextTier,
    pointsToNext: nextTier ? Math.max(0, nextThreshold - earnedPoints) : 0,
    progressPercent: nextTier ? Math.min(100, Math.round((earnedPoints / nextThreshold) * 100)) : 100,
    completedStays: completed.length,
    activeStays: active.length,
    perks
  };
}
