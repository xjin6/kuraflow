// Only explicit order cancellation or whole-line shortage excludes delivery and
// billing. The original items remain readable as history in either case.
export const deliveryItems = order => order.stage === 'cancelled' ? [] : (order.items || []).filter(line => line.shortageExcluded !== true);
