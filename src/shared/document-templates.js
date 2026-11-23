import {decimalSum,legacyRoundMoney} from './decimal-money.js';
// Stable values are persisted with assisted-entry orders; labels are UI-only.
export const DOCUMENT_TEMPLATES = Object.freeze([
  {id:'general',label:'通用模板'},
  {id:'beverage-split',label:'饮品拆分模板'},
]);
export const isDocumentTemplate = value => DOCUMENT_TEMPLATES.some(template=>template.id===value);
export const documentTemplate = value => isDocumentTemplate(value)?value:'general';
export const orderDocumentTemplate = order => documentTemplate(order?.documentTemplate??order?.entrySource?.documentTemplate);
export const CURRENT_DOCUMENT_ROUNDING_POLICY = 'jpy-document-half-up-v2';
export const PREVIOUS_DOCUMENT_ROUNDING_POLICY = 'jpy-document-half-up-v1';
export const LEGACY_DOCUMENT_ROUNDING_POLICY = 'legacy-exact-v1';
// Missing/unknown markers are historical. Viewing a PDF must never opt an old
// order into a new financial policy, nor infer issuance from a date or issuer.
export const orderDocumentRoundingPolicy = order => [CURRENT_DOCUMENT_ROUNDING_POLICY,PREVIOUS_DOCUMENT_ROUNDING_POLICY].includes(order?.documentRoundingPolicy)
  ? order.documentRoundingPolicy : LEGACY_DOCUMENT_ROUNDING_POLICY;
export const usesDecimalMoney=order=>orderDocumentRoundingPolicy(order)===CURRENT_DOCUMENT_ROUNDING_POLICY;
export const sumOrderMoney=(order,values)=>usesDecimalMoney(order)?decimalSum(values):legacyRoundMoney(values.reduce((sum,value)=>sum+Number(value),0));

/** Partition saved settlement lines, retaining each line's price and tax rounding. */
export function documentRecords(record,template='general') {
  if(!isDocumentTemplate(template))throw new Error('请选择有效的纳品书模板。');
  if(template==='general')return [{kind:'general',label:'通用模板',record}];
  const partitions=[
    {kind:'beverages',label:'饮品',lines:record.lines.filter(line=>line.category==='饮品')},
    {kind:'other',label:'其他商品',lines:record.lines.filter(line=>line.category!=='饮品')},
  ].filter(group=>group.lines.length);
  // Freight belongs to only one document: the other-goods sheet, or the sole sheet.
  const freightOwner=partitions.find(group=>group.kind==='other')||partitions[0];
  return partitions.map(group=>{
    const lines=group.lines.map((line,index)=>({...line,index:index+1}));
    const sum=key=>sumOrderMoney(record.order,lines.map(line=>line[key]??0));
    const taxUnknown=lines.filter(line=>line.tax===null).length;
    const shipping=group===freightOwner?record.shipping:0,shippingTax=group===freightOwner?record.shippingTax:0;
    return {kind:group.kind,label:group.label,record:{...record,lines,
      documentGroup:group.kind,
      unpriced:lines.filter(line=>line.price===null).length,taxUnknown,
      amount:sum('total'),net:taxUnknown?null:sum('net'),tax:taxUnknown?null:sum('tax'),gross:taxUnknown?null:sum('gross'),
      shipping,shippingTax,
      taxGroups:[...new Set(lines.filter(line=>line.tax!==null).map(line=>line.taxRate))].sort((a,b)=>a-b).map(rate=>({rate,
        net:sumOrderMoney(record.order,lines.filter(line=>line.taxRate===rate).map(line=>line.net)),
        tax:sumOrderMoney(record.order,lines.filter(line=>line.taxRate===rate).map(line=>line.tax)),
      })),
    }};
  });
}
