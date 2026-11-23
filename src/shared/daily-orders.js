import {documentIssuerSignature} from './document-issuer.js';
import {documentRecipientSignature,publicDocumentRecipient} from './document-recipient.js';
import {orderSettlement} from './settlement-data.js';
import {matchesSearch} from './search-text.js';
import {orderDocumentTemplate,orderDocumentRoundingPolicy,sumOrderMoney} from './document-templates.js';

const stages=['pending','packing','ready','delivering','delivered'];
const sumQuantity=values=>Number(values.reduce((sum,n)=>sum+Number(n||0),0).toPrecision(15));
const sumMoney=(rows,key,order)=>rows.some(row=>row[key]===null)?null:sumOrderMoney(order,rows.map(row=>row[key]));
const quantityKey=line=>JSON.stringify([line.productId,line.name,line.spec,line.unit,line.category]);
const priceKey=line=>JSON.stringify([line.price,line.taxBasis,line.taxRate,line.perBase]);
const knownDate=value=>{
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value||''))return '';
  const parsed=new Date(value+'T00:00:00Z');
  return Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===value?value:'';
};
export const deliveryDay=order=>knownDate(order.deliveryDate);
export const dailyOrderKey=order=>JSON.stringify([order.storeId,deliveryDay(order)||'unknown:'+order.id,Boolean(order.isDemo)]);
export const orderSubmittedTime=order=>{
  const value=order.submittedAt;
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T/.test(value))return null;
  const time=Date.parse(value);return Number.isFinite(time)?time:null;
};
/** Missing historical timestamps remain unknown; IDs only break stable ties. */
export function compareOrdersFIFO(a,b){
  const left=orderSubmittedTime(a),right=orderSubmittedTime(b);
  return (left===null?right===null?0:1:right===null?-1:left-right)||String(a.id).localeCompare(String(b.id));
}
export function nextPackingOrder(orders,current){
  return orders.filter(order=>order.id!==current.id&&order.deliveryDate===current.deliveryDate
    &&Boolean(order.isDemo)===Boolean(current.isDemo)&&['pending','packing'].includes(order.stage)).sort(compareOrdersFIFO)[0]||null;
}
export function todayOrderWork(orders,day,{includeDemo=false}={}){
  const visible=orders.filter(order=>order.stage!=='cancelled'&&(includeDemo||!order.isDemo));
  const submittedDay=order=>{const time=orderSubmittedTime(order);return time===null?'':new Date(time+9*60*60*1000).toISOString().slice(0,10);};
  return {newOrders:visible.filter(order=>submittedDay(order)===day).sort(compareOrdersFIFO),
    fulfillmentOrders:visible.filter(order=>order.deliveryDate===day&&['pending','packing','ready','delivering'].includes(order.stage)).sort(compareOrdersFIFO)};
}
const firstOutstanding=group=>group.orders.find(order=>!['delivered','cancelled'].includes(order.stage))||group.orders[0];
/** A read-only view over saved orders. Never creates or replaces a business order. */
export function dailyOrderSummary(model,orders,issuer={}) {
  orders=orders.filter(order=>order.stage!=='cancelled');
  if(!orders.length)throw new Error('没有可合并的订单。');
  const key=dailyOrderKey(orders[0]);
  if(orders.some(order=>dailyOrderKey(order)!==key))throw new Error('只能汇总同一门店、同一配送日的订单。');
  const unique=[...new Map(orders.map(order=>[order.id,order])).values()]
    .sort(compareOrdersFIFO);
  const issuerSignatures=new Set(unique.map(order=>documentIssuerSignature(order.documentIssuer)));
  const issuerConflict=issuerSignatures.size>1,savedIssuer=issuerConflict?null:unique[0].documentIssuer??null;
  const recipientSignatures=new Set(unique.map(order=>documentRecipientSignature(order.documentRecipient)));
  const recipientConflict=recipientSignatures.size>1,savedRecipient=recipientConflict?null:publicDocumentRecipient(unique[0].documentRecipient);
  const roundingPolicies=new Set(unique.map(orderDocumentRoundingPolicy)),roundingPolicyConflict=roundingPolicies.size>1;
  const documentTemplate=unique.some(order=>orderDocumentTemplate(order)==='beverage-split')?'beverage-split':'general';
  const documentNote=unique.filter(order=>String(order.documentNote||'').trim()).map(order=>order.id+'：'+order.documentNote).join('\n');
  const records=unique.map(order=>orderSettlement(model,order,issuer));
  const rawLines=records.flatMap(record=>record.lines.map((line,index)=>({...line,
    perBase:record.order.items.find(item=>item.productId===line.productId)?.perBase??null,
    sourceOrderId:record.id,sourceStage:record.order.stage,
  })));
  const priceGroups=new Map();
  for(const line of rawLines){const k=quantityKey(line)+priceKey(line);if(!priceGroups.has(k))priceGroups.set(k,[]);priceGroups.get(k).push(line);}
  const lines=[];
  for(const sources of priceGroups.values()){
    const first=sources[0],qty=sumQuantity(sources.map(line=>line.qty));
    const totals=Object.fromEntries(['total','net','tax','gross'].map(field=>[field,sumMoney(sources,field,unique[0])]));
    const recalculated=orderSettlement(model,{...unique[0],items:[{...first,productName:first.name,qty}]}).lines[0];
    // Keep original rows when combining would change even one cent of the
    // saved per-order arithmetic. No averaging or re-taxing historical prices.
    if(['total','net','tax','gross'].some(field=>recalculated[field]!==totals[field]))lines.push(...sources.map(line=>({...line,sourceOrderIds:[line.sourceOrderId]})));
    else lines.push({...first,...totals,qty,packedQty:sumQuantity(sources.map(line=>line.packedQty)),sourceOrderIds:sources.map(line=>line.sourceOrderId)});
  }
  const summaryGroups=new Map();
  for(const line of rawLines){const k=quantityKey(line);if(!summaryGroups.has(k))summaryGroups.set(k,[]);summaryGroups.get(k).push(line);}
  const summaryLines=[...summaryGroups.values()].map(sources=>{
    const first=sources[0],rates=new Map();
    for(const line of sources){const k=priceKey(line);if(!rates.has(k))rates.set(k,[]);rates.get(k).push(line);}
    return {...first,qty:sumQuantity(sources.map(line=>line.qty)),packedQty:sumQuantity(sources.map(line=>Math.min(line.qty,line.packedQty))),
      total:sumMoney(sources,'total',unique[0]),knownAmount:sumOrderMoney(unique[0],sources.map(line=>line.total??0)),
      prices:[...rates.values()].map(rows=>({...rows[0],qty:sumQuantity(rows.map(line=>line.qty)),total:sumMoney(rows,'total',unique[0]),sourceOrderIds:rows.map(line=>line.sourceOrderId)})),
      sourceOrderIds:[...new Set(sources.map(line=>line.sourceOrderId))]};
  });
  const productOrder=new Map([...summaryGroups.keys()].map((key,index)=>[key,index]));
  lines.sort((a,b)=>productOrder.get(quantityKey(a))-productOrder.get(quantityKey(b)));
  const day=deliveryDay(unique[0]),taxUnknown=records.reduce((n,r)=>n+r.taxUnknown,0);
  const allDelivered=unique.every(order=>order.stage==='delivered');
  const taxGroups=[...new Set(records.flatMap(record=>record.taxGroups.map(row=>row.rate)))].sort((a,b)=>a-b).map(rate=>({rate,
    net:sumOrderMoney(unique[0],records.map(record=>record.taxGroups.find(row=>row.rate===rate)?.net||0)),
    tax:sumOrderMoney(unique[0],records.map(record=>record.taxGroups.find(row=>row.rate===rate)?.tax||0))}));
  return {key,id:'daily:'+unique[0].storeId+':'+(day||unique[0].id),day,store:{...records[0].store},issuer:{...issuer},issuerConflict,recipientConflict,roundingPolicyConflict,
    order:{id:'daily:'+unique[0].storeId+':'+day,storeId:unique[0].storeId,deliveryDate:day,stage:allDelivered?'delivered':'pending',isDemo:Boolean(unique[0].isDemo),note:unique.filter(order=>order.note).map(order=>order.id+'：'+order.note).join('；'),
      entrySource:{documentTemplate},documentRoundingPolicy:orderDocumentRoundingPolicy(unique[0]),documentNote,...(savedIssuer?{documentIssuer:structuredClone(savedIssuer)}:{}),...(savedRecipient?{documentRecipient:savedRecipient}:{})},
    aggregation:{kind:'store-day',day,orderIds:unique.map(order=>order.id),count:unique.length},orders:unique,records,
    lines:lines.map((line,index)=>({...line,index:index+1})),summaryLines,productCount:new Set(rawLines.map(line=>line.productId)).size,
    statuses:stages.map(stage=>({stage,count:unique.filter(order=>order.stage===stage).length})).filter(row=>row.count),
    unpriced:records.reduce((n,r)=>n+r.unpriced,0),taxUnknown,
    amount:sumOrderMoney(unique[0],records.map(r=>r.amount)),net:sumMoney(records,'net',unique[0]),tax:sumMoney(records,'tax',unique[0]),gross:sumMoney(records,'gross',unique[0]),
    shipping:sumMoney(records,'shipping',unique[0]),shippingTax:sumMoney(records,'shippingTax',unique[0]),
    knownShipping:sumOrderMoney(unique[0],records.map(r=>r.shipping??0)),taxGroups};
}

export function groupDailyOrders(model,orders,issuer={}) {
  const groups=new Map();
  for(const order of orders){if(order.stage==='cancelled')continue;const key=dailyOrderKey(order);if(!groups.has(key))groups.set(key,[]);groups.get(key).push(order);}
  return [...groups.values()].map(rows=>dailyOrderSummary(model,rows,issuer))
    .sort((a,b)=>b.day.localeCompare(a.day)||compareOrdersFIFO(firstOutstanding(a),firstOutstanding(b))||a.key.localeCompare(b.key));
}

export function filterDailyOrders(groups,{status='all',query=''}={}) {
  // Match a group without truncating its members; totals always cover the day.
  return groups.filter(group=>(status==='all'||group.orders.some(order=>order.stage===status))
    &&matchesSearch(query,group.store.name,group.day,...group.orders.map(order=>order.id)));
}
