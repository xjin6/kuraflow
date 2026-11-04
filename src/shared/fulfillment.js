// Only this explicit whole-line decision excludes delivery/billing. Free-text
// shortages and legacy notes never silently change quantities or historical PDFs.
export const deliveryItems = order => (order.items || []).filter(line => line.shortageExcluded !== true);
