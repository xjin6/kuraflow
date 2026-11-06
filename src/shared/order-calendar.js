const validDay=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
export function orderCalendarRange(from,to) {
  if(!validDay(from)||!validDay(to)||from>to||(Date.parse(to)-Date.parse(from))/86400000>62)throw Object.assign(new Error('订单日历日期范围不正确。'),{status:400,publicError:true});
  return {from,to};
}
export function countDeliveryOrders(orders,{from,to,storeId='',includeDemo=false}) {
  orderCalendarRange(from,to);const counts=new Map();
  for(const order of orders){
    const day=order.deliveryDate;
    if(order.deletedAt||order.stage==='cancelled'||!validDay(day)||day<from||day>to||(storeId&&order.storeId!==storeId)||(!includeDemo&&order.isDemo))continue;
    counts.set(day,(counts.get(day)||0)+1);
  }
  return {counts:[...counts].sort(([a],[b])=>a.localeCompare(b)).map(([date,count])=>({date,count}))};
}
