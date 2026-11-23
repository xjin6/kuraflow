import {documentIssuerSignature} from './document-issuer.js';
import {documentRecipientSignature,orderRecipient} from './document-recipient.js';
import {documentRecords,orderDocumentTemplate,orderDocumentRoundingPolicy,LEGACY_DOCUMENT_ROUNDING_POLICY,usesDecimalMoney,sumOrderMoney} from './document-templates.js';
import {decimalRound,decimalSum,decimalProduct,decimalTax,legacyRoundMoney} from './decimal-money.js';
import {deliveryItems,deliveryQuantity} from './fulfillment.js';
import {matchesSearch} from './search-text.js';
// Settlement views are computed from saved orders, never from the reference PDFs.
export const roundAmount = legacyRoundMoney;
const amount = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
export const orderMonth = order => String(order.deliveryDate || order.date || order.submittedAt || '').slice(0, 7);
export const tokyoDate = () => new Intl.DateTimeFormat('en-CA', { timeZone:'Asia/Tokyo', year:'numeric', month:'2-digit', day:'2-digit' }).format(new Date());

// Only explicitly marked new orders round the final payable to yen. Historical
// orders retain exact totals; prices, line totals and tax groups never change.
// An unspecified freight is not
// invented; as before, goods-only notes do not include unspecified freight.
export function documentPayable(record) {
  if(record.roundingPolicyConflict||record.recipientConflict)return {exactPayable:null,payableAmount:null,roundingDelta:null};
  if(!amount(record.gross))return {exactPayable:null,payableAmount:null,roundingDelta:null};
  if(!amount(record.shipping)&&Number(record.knownShipping||0)>0)return {exactPayable:null,payableAmount:null,roundingDelta:null};
  const hasFreight=amount(record.shipping)&&Number(record.shipping)!==0;
  if(hasFreight&&!amount(record.shippingTax))return {exactPayable:null,payableAmount:null,roundingDelta:null};
  const exactPayable=usesDecimalMoney(record.order)?decimalSum([Number(record.gross),...(hasFreight?[Number(record.shipping),Number(record.shippingTax)]:[])]):roundAmount(Number(record.gross)+(hasFreight?Number(record.shipping)+Number(record.shippingTax):0));
  const payableAmount=orderDocumentRoundingPolicy(record.order)===LEGACY_DOCUMENT_ROUNDING_POLICY?exactPayable
    :usesDecimalMoney(record.order)?decimalRound(exactPayable,0):Math.round(exactPayable+Number.EPSILON);
  return {exactPayable,payableAmount,roundingDelta:usesDecimalMoney(record.order)?decimalSum([payableAmount,-exactPayable]):roundAmount(payableAmount-exactPayable)};
}

export function orderSettlement(model, order, issuer = {}) {
  if(order.stage==='cancelled')throw new Error('已撤销订单不能导出纳品书。');
  const store = orderRecipient(order,model.getStore(order.storeId)),decimal=usesDecimalMoney(order);
  const lines = deliveryItems(order).map((line, index) => {
    const product = model.getProduct(line.productId) || {};
    const qty = deliveryQuantity(line), price = amount(line.price) ? Number(line.price) : null;
    const total = price === null ? null : decimal?decimalProduct([qty,price]):roundAmount(qty * price);
    const taxKnown = price !== null && ['inclusive','exclusive'].includes(line.taxBasis) && amount(line.taxRate) && Number(line.taxRate) >= 0;
    const rate = taxKnown ? Number(line.taxRate) : null;
    const tax = !taxKnown ? null : decimal?decimalTax(total,line.taxBasis,rate):roundAmount(line.taxBasis === 'inclusive' ? total - total / (1 + rate) : total * rate);
    return { index:index + 1, productId:line.productId, name:line.productName || product.name || line.productId,
      spec:line.spec ?? product.spec ?? '', category:line.category ?? product.category ?? '', unit:line.unit || product.unit || '', qty, packedQty:Number(line.packedQty || 0), price, total,
      taxBasis:line.taxBasis || 'unspecified', taxRate:rate, tax,
      net:taxKnown ? decimal?decimalSum([total,...(line.taxBasis==='inclusive'?[-tax]:[])]):roundAmount(line.taxBasis === 'inclusive' ? total - tax : total) : null,
      gross:taxKnown ? decimal?decimalSum([total,...(line.taxBasis==='exclusive'?[tax]:[])]):roundAmount(line.taxBasis === 'exclusive' ? total + tax : total) : null };
  });
  const unpriced = lines.filter(line => line.price === null).length;
  const taxUnknown = lines.filter(line => line.tax === null).length;
  const sum = key => sumOrderMoney(order,lines.map(line=>line[key]??0));
  const shipping = amount(order.shipping) ? Number(order.shipping) : null;
  const shippingTax = amount(order.shippingTax) ? Number(order.shippingTax) : null;
  return { id:order.id, order, store:{...store}, issuer:{...(order.documentIssuer?.issuer||issuer)}, lines, unpriced, taxUnknown,
    amount:sum('total'), net:taxUnknown ? null : sum('net'), tax:taxUnknown ? null : sum('tax'),
    gross:taxUnknown ? null : sum('gross'), shipping, shippingTax,
    taxGroups:[...new Set(lines.filter(line => line.tax !== null).map(line => line.taxRate))].sort((a,b)=>a-b).map(rate => ({
      rate, net:sumOrderMoney(order,lines.filter(line => line.taxRate === rate).map(line=>line.net)),
      tax:sumOrderMoney(order,lines.filter(line => line.taxRate === rate).map(line=>line.tax))
    })) };
}

const settlementDayKey=order=>{
  const raw=order.deliveryDate,valid=typeof raw==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(raw)&&Number.isFinite(Date.parse(raw+'T00:00:00Z'))&&new Date(raw+'T00:00:00Z').toISOString().slice(0,10)===raw;
  return JSON.stringify([order.storeId,valid?raw:'unknown:'+order.id,Boolean(order.isDemo)]);
};

export function settlementOrders(model, { storeId = '', month = '', includeDemo = false, query = '' } = {}) {
  const scoped=model.state.orders.filter(order => order.stage!=='cancelled' && (!storeId || order.storeId === storeId)
    && (!month || orderMonth(order) === month) && (includeDemo || !order.isDemo));
  // Search selects a complete delivery-day group. Computing a daily payable
  // from only the matching original order would silently change its rounding.
  const matches=new Set(scoped.filter(order=>matchesSearch(query,order.id,model.getStore(order.storeId)?.name)).map(settlementDayKey));
  return scoped.filter(order=>matches.has(settlementDayKey(order)))
    .slice().sort((a,b)=>String(b.deliveryDate).localeCompare(String(a.deliveryDate)) || String(b.submittedAt || '').localeCompare(String(a.submittedAt || '')));
}

export function dailyDocumentTotals(records) {
  const groups=new Map();
  for(const record of records){
    if(record.order.stage==='cancelled')continue;
    const key=settlementDayKey({...record.order,storeId:record.store.id});
    if(!groups.has(key))groups.set(key,[]);groups.get(key).push(record);
  }
  let payableAmount=0,exactPayable=0,roundingDelta=0,unknown=0,documentCount=0;
  const count=entries=>{for(const entry of entries){documentCount++;const total=documentPayable(entry.record);if(total.payableAmount===null){unknown++;continue;}payableAmount+=total.payableAmount;exactPayable+=total.exactPayable;roundingDelta+=total.roundingDelta;}};
  for(const rows of groups.values()){
    const issuers=new Set(rows.map(r=>documentIssuerSignature(r.order.documentIssuer)));
    const recipients=new Set(rows.map(r=>documentRecipientSignature(r.order.documentRecipient)));
    const roundingPolicies=new Set(rows.map(r=>orderDocumentRoundingPolicy(r.order)));
    // The daily export refuses mixed issuers. Its accounting fallback must be
    // the same individual notes, not an unexportable issuer subgroup total.
    if(issuers.size>1||recipients.size>1||roundingPolicies.size>1){for(const row of rows)count(documentRecords(row,orderDocumentTemplate(row.order)));continue;}
    const sum=key=>rows.some(r=>r[key]===null)?null:sumOrderMoney(rows[0].order,rows.map(r=>Number(r[key]||0)));
    const record={...rows[0],lines:rows.flatMap(r=>r.lines),amount:sum('amount'),net:sum('net'),tax:sum('tax'),gross:sum('gross'),shipping:sum('shipping'),shippingTax:sum('shippingTax'),knownShipping:sumOrderMoney(rows[0].order,rows.map(r=>Number(r.shipping||0))),taxUnknown:rows.reduce((n,r)=>n+r.taxUnknown,0)};
    const template=rows.some(r=>orderDocumentTemplate(r.order)==='beverage-split')?'beverage-split':'general';count(documentRecords(record,template));
  }
  return {payableAmount:unknown?null:roundAmount(payableAmount),exactPayable:unknown?null:roundAmount(exactPayable),roundingDelta:unknown?null:roundAmount(roundingDelta),payableUnknown:unknown,documentCount};
}

export function settlementSummary(records) {
  records=records.filter(record=>record.order.stage!=='cancelled');
  return { ...dailyDocumentTotals(records), count:records.length, delivered:records.filter(r=>r.order.stage === 'delivered').length,
    amount:roundAmount(records.reduce((sum,r)=>sum+r.amount,0)),
    deliveredAmount:roundAmount(records.filter(r=>r.order.stage==='delivered').reduce((sum,r)=>sum+r.amount,0)),
    unpriced:records.reduce((sum,r)=>sum+r.unpriced,0), taxUnknown:records.reduce((sum,r)=>sum+r.taxUnknown,0),
    tax:records.some(r=>r.tax===null) ? null : roundAmount(records.reduce((sum,r)=>sum+r.tax,0)),
    gross:records.some(r=>r.gross===null) ? null : roundAmount(records.reduce((sum,r)=>sum+r.gross,0)) };
}

export function monthlySettlement(records) {
  const groups = new Map();
  for (const record of records) {
    if(record.order.stage==='cancelled')continue;
    const month = orderMonth(record.order), key = record.store.id + ':' + month;
    if (!groups.has(key)) groups.set(key, { month, store:record.store, records:[] });
    groups.get(key).records.push(record);
  }
  return [...groups.values()].map(group=>({...group,...settlementSummary(group.records)}))
    .sort((a,b)=>b.month.localeCompare(a.month) || a.store.name.localeCompare(b.store.name, 'zh-CN'));
}
