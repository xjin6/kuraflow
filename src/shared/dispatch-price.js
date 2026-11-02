export function dispatchPrice(value) {
  if(!['number','string'].includes(typeof value)||String(value).trim()==='')throw new Error('请填写有效单价，最多两位小数。');
  const price=Number(value);
  if(!Number.isFinite(price)||price<0||price>1e9||Math.abs(price*100-Math.round(price*100))>0.00001)throw new Error('请填写有效单价，最多两位小数。');
  return Math.round(price*100)/100;
}
export const hasDispatchPrice=row=>Object.hasOwn(row,'overridePrice');
export function dispatchRowPrice(row,quote) {
  return hasDispatchPrice(row)?dispatchPrice(row.overridePrice):quote?.price??null;
}
