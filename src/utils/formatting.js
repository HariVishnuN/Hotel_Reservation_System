export const HOUSEKEEPING_DISPLAY_OPTIONS = ['Clean', 'Needs Cleaning', 'Inspected'];

export function displayHousekeepingStatus(status) {
  if (status === 'Dirty' || status === 'In Progress') return 'Needs Cleaning';
  if (status === 'Clean' || status === 'Needs Cleaning' || status === 'Inspected') return status;
  return 'Clean';
}

export function formatInr(amount, { decimals = 0 } = {}) {
  const num = Number(amount || 0);
  if (!Number.isFinite(num)) return '₹0';
  return `₹${num.toLocaleString('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  })}`;
}

export function validateHotelForm(values) {
  const errors = {};
  if (!values.name || values.name.trim().length < 3) errors.name = 'Property name must be at least 3 characters.';
  if (!values.city || values.city.trim().length < 2) errors.city = 'City is required.';
  if (!values.address || values.address.trim().length < 5) errors.address = 'Address must be at least 5 characters.';
  if (!values.description || values.description.trim().length < 5) {
    errors.description = 'Description must be at least 5 characters.';
  }
  if (values.heroImageUrl && values.heroImageUrl.trim()) {
    const url = values.heroImageUrl.trim();
    if (!url.startsWith('http://') && !url.startsWith('https://') && !url.startsWith('/')) {
      errors.heroImageUrl = 'Image URL must start with https://, http://, or /.';
    }
  }
  return errors;
}

export function validateRoomForm(values) {
  const errors = {};
  if (!values.hotelId) errors.hotelId = 'Select an owned property.';
  if (!values.roomId || values.roomId.trim().length < 2) errors.roomId = 'Room code is required (min 2 chars).';
  if (!values.title || values.title.trim().length < 3) errors.title = 'Room title must be at least 3 characters.';
  if (!values.description || values.description.trim().length < 5) errors.description = 'Description must be at least 5 characters.';
  const price = Number(values.pricePerNight);
  if (!Number.isFinite(price) || price < 20 || price > 500000) {
    errors.pricePerNight = 'Nightly rate must be between ₹20 and ₹5,00,000.';
  }
  const cap = Number(values.roomCapacity);
  if (!Number.isInteger(cap) || cap < 1 || cap > 12) {
    errors.roomCapacity = 'Guest capacity must be between 1 and 12.';
  }
  return errors;
}

export function validateYieldRules(values) {
  const errors = {};
  const high = Number(values.highOccupancyThreshold);
  const low = Number(values.lowOccupancyThreshold);
  const surge = Number(values.surgePercent);
  const discount = Number(values.discountPercent);
  if (!Number.isFinite(high) || high < 35 || high > 95) {
    errors.highOccupancyThreshold = 'High threshold must be 35%–95%.';
  }
  if (!Number.isFinite(low) || low < 5 || low > 45) {
    errors.lowOccupancyThreshold = 'Low threshold must be 5%–45%.';
  }
  if (Number.isFinite(low) && Number.isFinite(high) && low >= high) {
    errors.lowOccupancyThreshold = 'Low threshold must be strictly below high threshold.';
  }
  if (!Number.isFinite(surge) || surge < 0 || surge > 60) {
    errors.surgePercent = 'Surge % must be 0%–60%.';
  }
  if (!Number.isFinite(discount) || discount < 0 || discount > 50) {
    errors.discountPercent = 'Discount % must be 0%–50%.';
  }
  const minGuard = values.minPriceGuard ? Number(values.minPriceGuard) : null;
  const maxGuard = values.maxPriceGuard ? Number(values.maxPriceGuard) : null;
  if (minGuard && maxGuard && minGuard > maxGuard) {
    errors.maxPriceGuard = 'Max price guard cannot be below min price guard.';
  }
  return errors;
}

export function deriveBoundaryErrorState(error) {
  return {
    hasError: true,
    message: error?.message || 'An unexpected rendering issue occurred.'
  };
}
