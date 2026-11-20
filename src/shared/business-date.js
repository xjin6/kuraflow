import {earliestStoreDeliveryDate,storeDeliveryDeadline} from './store-order-policy.js';

export const todayInTokyo = (now=Date.now()) => new Date(now+9*60*60*1000).toISOString().slice(0,10);

export function cartDateForVisit(state,now=Date.now()) {
  const earliest=earliestStoreDeliveryDate(now);
  const hasDraft=Object.values(state.cart||{}).some(qty=>Number(qty)>0)||Boolean(String(state.cartNote||'').trim());
  const date=state.cartDeliveryDate;
  return hasDraft&&storeDeliveryDeadline(date)!==null&&date>=earliest?date:earliest;
}
