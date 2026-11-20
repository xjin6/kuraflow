// Keep ordered quantities immutable; only explicit, validated shortages reduce
// this delivery. Text notes never change delivery or billing quantities.
export function shortageQuantity(line) {
  const ordered=Number(line?.qty||0);
  if(line?.shortageExcluded===true)return ordered;
  const missing=Number(line?.shortageQty||0);
  return Number.isFinite(missing)&&missing>=0&&missing<=ordered?missing:0;
}
export const deliveryQuantity = line => Number(Math.max(0,Number(line?.qty||0)-shortageQuantity(line)).toPrecision(15));
export function deliveryBaseQuantity(line) {
  const ordered=Number(line?.qty||0),qty=deliveryQuantity(line);
  if(!qty)return 0;
  const base=Number(line?.baseQty);
  if(Number.isFinite(base)&&base>0&&ordered>0)return Number((base*qty/ordered).toPrecision(15));
  const factor=Number(line?.perBase);
  return Number((qty/(Number.isFinite(factor)&&factor>0?factor:1)).toPrecision(15));
}
export const deliveryItems = order => order.stage === 'cancelled' ? [] : (order.items || []).filter(line => deliveryQuantity(line)>0);
