const TOKYO_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const CUTOFF_MS = 4 * 60 * 60 * 1000;

const timestamp = now => {
  const value = now instanceof Date ? now.getTime() : typeof now === 'number' ? now : Date.parse(now);
  return Number.isFinite(value) ? value : null;
};

export function storeDeliveryDeadline(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const midnight = Date.parse(date + 'T00:00:00Z');
  if (!Number.isFinite(midnight) || new Date(midnight).toISOString().slice(0, 10) !== date) return null;
  return midnight - TOKYO_OFFSET_MS + CUTOFF_MS;
}

export function earliestStoreDeliveryDate(now = Date.now()) {
  const time = timestamp(now);
  if (time === null) throw new Error('暂时无法确认下单时间，请刷新后重试。');
  const local = time + TOKYO_OFFSET_MS;
  const day = Math.floor(local / DAY_MS) * DAY_MS;
  return new Date(day + (local - day >= CUTOFF_MS ? DAY_MS : 0)).toISOString().slice(0, 10);
}

export function storeOrderSubmissionPolicy(date, now = Date.now()) {
  const deadline = storeDeliveryDeadline(date), time = timestamp(now);
  if (deadline === null || time === null) return {allowed:false,code:'invalid_date',reason:'请选择有效的配送日期。',deadline};
  if (time >= deadline) return {allowed:false,code:'cutoff',reason:'该配送日期已截单，请选择其他配送日期。',deadline};
  return {allowed:true,code:'allowed',reason:'',deadline};
}

export function storeOrderEditPolicy(order, now = Date.now()) {
  const result = (editable, code, reason) => ({editable,code,reason,deadline:storeDeliveryDeadline(order?.deliveryDate)});
  if (!order) return result(false,'missing','订单不存在。');
  if (order.stage === 'cancelled') return result(false,'cancelled','订单已撤销。');
  if (!['pending','packing','ready'].includes(order.stage)) {
    return result(false,'processing','订单已开始配送，不能自行修改或撤销，请联系厨房。');
  }
  return result(true,'editable','');
}
