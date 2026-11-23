import {deliveryItems,shortageQuantity} from './fulfillment.js';
import {orderSettlement} from './settlement-data.js';

export function csvCell(value) {
  let text = String(value ?? '');
  // Spreadsheet formula prefixes are data, including after leading whitespace.
  if (typeof value !== 'number' && /^[\s]*[=+@-]/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}

export function packingCSV(model, orders, labels) {
  const rows = [['订单编号','门店','配送日期','状态','商品','规格','单位','订购数量','实配数量','缺货数量','报价单价JPY','金额JPY','备注']];
  for (const order of orders) {
    const items = deliveryItems(order);
    if (!items.length) continue;
    const record = orderSettlement(model,order);
    record.lines.forEach((line,index) => {
      const original = items[index];
      rows.push([order.id,record.store.name,order.deliveryDate,labels[order.stage] || order.stage,
        line.name,line.spec,line.unit,original.qty,line.packedQty,shortageQuantity(original),
        line.price === null ? '待报价' : line.price,line.total === null ? '待报价' : line.total,order.note]);
    });
  }
  return rows.length === 1 ? null : '\uFEFF' + rows.map(row => row.map(csvCell).join(',')).join('\r\n');
}
