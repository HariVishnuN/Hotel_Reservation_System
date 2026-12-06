export function roundCurrency(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

export const DEFAULT_YIELD_AUTOPILOT = {
  highOccupancyThreshold: 60,
  surgePercent: 10,
  lowOccupancyThreshold: 25,
  discountPercent: 10,
  minPriceGuard: null,
  maxPriceGuard: null,
  enabled: true,
  customized: false
};

export function computeDynamicPricing({ basePricePerNight, occupancyRate, enabled, yieldAutopilot }) {
  const base = roundCurrency(basePricePerNight);
  const occupancyPercent = Math.round(occupancyRate * 100);
  if (!enabled || yieldAutopilot?.enabled === false) {
    return {
      factor: 1,
      label: yieldAutopilot?.enabled === false ? 'Yield Autopilot Paused' : 'Fixed Rate',
      yieldReason: 'Dynamic yield disabled; base tariff applied.',
      tier: 'fixed',
      effectivePricePerNight: base,
      clamped: false,
      minPriceGuard: yieldAutopilot?.minPriceGuard ?? null,
      maxPriceGuard: yieldAutopilot?.maxPriceGuard ?? null,
      occupancyPercent
    };
  }

  let factor = 1;
  let label = 'Standard Demand';
  let tier = 'standard';
  let yieldReason = `Occupancy at ${occupancyPercent}% falls within standard demand band.`;

  if (yieldAutopilot?.customized) {
    const highThreshold = Number(yieldAutopilot.highOccupancyThreshold ?? 60);
    const surgePercent = Number(yieldAutopilot.surgePercent ?? 10);
    const lowThreshold = Number(yieldAutopilot.lowOccupancyThreshold ?? 25);
    const discountPercent = Number(yieldAutopilot.discountPercent ?? 10);

    if (occupancyPercent >= highThreshold && surgePercent > 0) {
      factor = roundCurrency(1 + surgePercent / 100);
      label = `Autopilot Surge (+${surgePercent}%)`;
      tier = surgePercent >= 18 ? 'peak' : 'high';
      yieldReason = `Occupancy ${occupancyPercent}% >= ${highThreshold}% threshold triggered +${surgePercent}% surge.`;
    } else if (occupancyPercent <= lowThreshold && discountPercent > 0) {
      factor = roundCurrency(Math.max(0.5, 1 - discountPercent / 100));
      label = `Autopilot Boost (-${discountPercent}%)`;
      tier = 'offpeak';
      yieldReason = `Occupancy ${occupancyPercent}% <= ${lowThreshold}% threshold triggered -${discountPercent}% fill promo.`;
    }
  } else if (occupancyRate >= 0.8) {
    factor = 1.2;
    label = 'Peak Occupancy (+20%)';
    tier = 'peak';
    yieldReason = `Peak occupancy (${occupancyPercent}% >= 80%) applied +20% surge.`;
  } else if (occupancyRate >= 0.6) {
    factor = 1.1;
    label = 'High Demand (+10%)';
    tier = 'high';
    yieldReason = `High demand (${occupancyPercent}% >= 60%) applied +10% adjustment.`;
  } else if (occupancyRate <= 0.25) {
    factor = 0.9;
    label = 'Quiet Season (-10%)';
    tier = 'offpeak';
    yieldReason = `Quiet window (${occupancyPercent}% <= 25%) applied -10% value discount.`;
  }

  const rawEffective = roundCurrency(base * factor);
  let effective = rawEffective;
  const minGuard = yieldAutopilot?.minPriceGuard ? roundCurrency(yieldAutopilot.minPriceGuard) : null;
  const maxGuard = yieldAutopilot?.maxPriceGuard ? roundCurrency(yieldAutopilot.maxPriceGuard) : null;
  if (minGuard && effective < minGuard) {
    effective = minGuard;
    yieldReason += ` Floored at ₹${minGuard} min guard.`;
  }
  if (maxGuard && effective > maxGuard) {
    effective = maxGuard;
    yieldReason += ` Capped at ₹${maxGuard} max guard.`;
  }

  return {
    factor,
    label,
    yieldReason,
    tier,
    effectivePricePerNight: effective,
    clamped: effective !== rawEffective,
    minPriceGuard: minGuard,
    maxPriceGuard: maxGuard,
    occupancyPercent
  };
}

export function computeDemandPulse({ occupancyRate = 0, pricingTier = 'standard' }) {
  if (occupancyRate >= 0.65 || pricingTier === 'peak' || pricingTier === 'high') {
    return 'High Demand';
  }
  if (occupancyRate <= 0.3 || pricingTier === 'offpeak') {
    return 'Value Window';
  }
  return 'Balanced';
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
