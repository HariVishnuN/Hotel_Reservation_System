export function roundCurrency(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

export function computeDynamicPricing({ basePricePerNight, occupancyRate, enabled }) {
  const base = roundCurrency(basePricePerNight);
  if (!enabled) {
    return {
      factor: 1,
      label: 'Fixed Rate',
      tier: 'fixed',
      effectivePricePerNight: base,
      occupancyPercent: Math.round(occupancyRate * 100)
    };
  }

  let factor = 1;
  let label = 'Standard Demand';
  let tier = 'standard';

  if (occupancyRate >= 0.8) {
    factor = 1.2;
    label = 'Peak Occupancy (+20%)';
    tier = 'peak';
  } else if (occupancyRate >= 0.6) {
    factor = 1.1;
    label = 'High Demand (+10%)';
    tier = 'high';
  } else if (occupancyRate <= 0.25) {
    factor = 0.9;
    label = 'Quiet Season (-10%)';
    tier = 'offpeak';
  }

  return {
    factor,
    label,
    tier,
    effectivePricePerNight: roundCurrency(base * factor),
    occupancyPercent: Math.round(occupancyRate * 100)
  };
}

export function buildStayPriceBreakdown({
  basePricePerNight,
  effectivePricePerNight,
  dynamicPricingFactor,
  dynamicPricingLabel,
  nights,
  taxRate = 0.12
}) {
  const safeNights = Math.max(1, Number(nights) || 1);
  const baseSubtotal = roundCurrency(basePricePerNight * safeNights);
  const roomSubtotal = roundCurrency(effectivePricePerNight * safeNights);
  const dynamicAdjustment = roundCurrency(roomSubtotal - baseSubtotal);
  const taxesAndFees = roundCurrency(roomSubtotal * taxRate);
  const totalAmount = roundCurrency(roomSubtotal + taxesAndFees);

  return {
    nights: safeNights,
    basePricePerNight: roundCurrency(basePricePerNight),
    effectivePricePerNight: roundCurrency(effectivePricePerNight),
    dynamicPricingFactor,
    dynamicPricingLabel,
    baseSubtotal,
    dynamicAdjustment,
    roomSubtotal,
    taxRate,
    taxesAndFees,
    totalAmount
  };
}
