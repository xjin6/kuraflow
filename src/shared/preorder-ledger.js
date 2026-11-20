import {deliveryQuantity} from './fulfillment.js';

const fail=(message,status=400,code='PREORDER_INVALID')=>{throw Object.assign(new Error(message),{status,code,publicError:true});};
const cleanNumber=value=>typeof value==='number'||typeof value==='string'&&value.trim()!==''?Number(value):NaN;
const scaleFor=unit=>String(unit).trim().toUpperCase()==='KG'?1000:1;
function quantity(value,unit,{signed=false,zero=false}={}){
  const number=cleanNumber(value),scale=scaleFor(unit);
  if(!Number.isFinite(number)||Math.abs(number)>1e9||(!signed&&number<0)||(!zero&&number===0)||Math.abs(number*scale-Math.round(number*scale))>1e-6)fail('预购数量须符合单位精度，重量最多三位小数，其他单位使用整数。');
  return Math.round(number*scale)/scale;
}
function identifier(value){if(typeof value!=='string'||!value.trim()||value.length>160||/[\u0000-\u001f]/.test(value))fail('预购台账标识不正确。');return value;}
function reason(value,required=false){if(typeof value!=='string'||value.length>1000||required&&!value.trim())fail('请填写数量调整原因。');return value.trim();}
function metadata(meta){
  if(!meta||typeof meta.at!=='string'||!Number.isFinite(Date.parse(meta.at)))fail('预购台账操作资料不完整。');
  return {id:identifier(meta.eventId||meta.id),at:meta.at,actorId:identifier(meta.actorId)};
}
function version(ledger,expectedVersion){if(!ledger||!Number.isSafeInteger(ledger.version)||!Number.isSafeInteger(expectedVersion)||ledger.version!==expectedVersion)fail('预购台账已更新，请重新核对。',409,'PREORDER_VERSION_CHANGED');}
function append(ledger,event){
  if(!Array.isArray(ledger.events)||ledger.events.length>=5000)fail('预购台账记录过多，请联系平台。');
  return {...ledger,version:ledger.version+1,updatedAt:event.at,events:[...ledger.events,event]};
}
export function preorderBalance(ledger){
  const total=quantity(ledger.totalQty,ledger.unit),events=ledger.events||[],scale=scaleFor(ledger.unit);
  let adjustmentTicks=0,redeemedTicks=0;
  for(const event of events){
    if(event.type==='adjustment')adjustmentTicks+=Math.round(quantity(event.quantity,ledger.unit,{signed:true})*scale);
    else if(event.type==='delivery')redeemedTicks+=Math.round(quantity(event.quantity,ledger.unit)*scale);
  }
  const remainingTicks=Math.round(total*scale)+adjustmentTicks-redeemedTicks;
  if(![adjustmentTicks,redeemedTicks,remainingTicks].every(Number.isSafeInteger))fail('预购剩余数量超出范围。');
  return {total,adjustments:adjustmentTicks/scale,redeemed:redeemedTicks/scale,remaining:remainingTicks/scale};
}
export function createQuantityLedger(value,meta,allLedgers=[]){
  if(!value||typeof value.unit!=='string'||!value.unit.trim()||value.unit.length>32)fail('请选择有效的预购商品和单位。');
  const storeId=identifier(value.storeId),productId=identifier(value.productId),unit=value.unit.trim(),perBase=Number(value.perBase);
  if(!Number.isFinite(perBase)||perBase<=0||perBase>1e9)fail('预购商品的单位换算尚未确认。');
  if(allLedgers.some(row=>row.storeId===storeId&&row.productId===productId&&row.unit===unit))fail('该商品和单位已有预购台账，请记录数量调整。',409,'PREORDER_EXISTS');
  const totalQty=quantity(value.totalQty,unit),event={...metadata(meta),type:'created',quantity:totalQty,reason:reason(value.reason||'')};
  return {id:identifier(meta.id),storeId,productId,productName:typeof value.productName==='string'?value.productName.slice(0,120):'',unit,perBase,totalQty,version:1,createdAt:event.at,createdBy:event.actorId,updatedAt:event.at,events:[event]};
}
export function adjustQuantityLedger(ledger,changes,expectedVersion,meta){
  version(ledger,expectedVersion);
  const amount=quantity(changes?.quantity,ledger.unit,{signed:true}),balance=preorderBalance(ledger);
  const remainingTicks=Math.round(balance.remaining*scaleFor(ledger.unit))+Math.round(amount*scaleFor(ledger.unit));
  if(remainingTicks<0)fail('调整后预购剩余数量不能小于零。');
  if(remainingTicks>1e9*scaleFor(ledger.unit))fail('预购剩余数量超出范围。');
  return append(ledger,{...metadata(meta),type:'adjustment',quantity:amount,reason:reason(changes?.reason,true)});
}
export function preorderDeliveryQuantity(ledger,order,lineIndex){
  if(!order||order.stage!=='delivered'||order.isDemo===true)fail('只能登记已送达的真实订单。');
  if(order.storeId!==ledger.storeId)fail('订单不属于此门店。',403,'PREORDER_STORE_MISMATCH');
  if(!Number.isSafeInteger(lineIndex)||lineIndex<0)fail('请选择有效的订单商品行。');
  const line=order.items?.[lineIndex];
  if(!line||line.productId!==ledger.productId)fail('订单商品与预购商品不一致。');
  const delivered=deliveryQuantity(line);
  if(!Number.isFinite(delivered)||delivered<=0)fail('此商品行没有可登记的配送数量。');
  let factor=Number(line.perBase);
  if(!Number.isFinite(factor)||factor<=0){const base=Number(line.baseQty),ordered=Number(line.qty);factor=Number.isFinite(base)&&base>0&&ordered>0?ordered/base:null;}
  let converted;
  if(factor>0){const target=Number(ledger.perBase);if(!Number.isFinite(target)||target<=0)fail('预购商品的单位换算尚未确认。');converted=delivered/factor*target;}
  else if(line.unit===ledger.unit)converted=delivered;
  else fail('订单缺少已保存的单位换算，不能登记领用。');
  const scale=scaleFor(ledger.unit);
  if(!Number.isFinite(converted)||converted<=0||Math.abs(converted*scale-Math.round(converted*scale))>1e-6)fail('换算后的领用数量不符合台账单位精度。');
  return quantity(Math.round(converted*scale)/scale,ledger.unit);
}
export function preorderLineRegistered(allLedgers,orderId,lineIndex){
  return allLedgers.some(row=>(row.events||[]).some(event=>event.type==='delivery'&&event.orderId===orderId&&event.lineIndex===lineIndex));
}
export function redeemQuantityLedger(ledger,order,lineIndex,expectedVersion,meta,allLedgers=[]){
  version(ledger,expectedVersion);
  if(preorderLineRegistered([ledger,...allLedgers],order?.id,lineIndex))fail('此订单商品行已登记领用。',409,'PREORDER_ALREADY_REDEEMED');
  const amount=preorderDeliveryQuantity(ledger,order,lineIndex),balance=preorderBalance(ledger);
  if(Math.round(amount*scaleFor(ledger.unit))>Math.round(balance.remaining*scaleFor(ledger.unit)))fail('此订单的领用数量超过预购余额。');
  const line=order.items[lineIndex];
  return append(ledger,{...metadata(meta),type:'delivery',quantity:amount,reason:'',orderId:identifier(order.id),lineIndex,orderUnit:line.unit,orderQty:deliveryQuantity(line),deliveryDate:order.deliveryDate||'',orderVersion:order.editVersion||0});
}
