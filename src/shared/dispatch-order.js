import {dispatchName} from './dispatch-name.js';
import {isWeightUnit} from './data.js';
import {dispatchRowPrice,hasDispatchPrice} from './dispatch-price.js';
import {normalizeSearchText} from './search-text.js';

const fail=message=>{throw Object.assign(new Error(message),{status:400,publicError:true});};
export function dispatchCatalogue(model,storeId) {
  const store=model.getStore(storeId);
  if(!store||store.deletedAt)fail('请选择有效的门店。');
  const plan=model.getStoreQuotePlan(storeId);
  return model.state.products.filter(p=>!p.deletedAt&&plan?.productAvailability?.[p.id]!==false).map(p=>({id:p.id,name:p.name,spec:p.spec||'',category:p.category||'',units:model.getSaleUnits(p.id).map(({unit,perBase})=>{
    const quote=model.getUnitQuote(storeId,p.id,unit);
    return {unit,perBase,price:quote.price,taxBasis:quote.taxBasis,taxRate:quote.taxRate};
  })}));
}

export function normalizeDispatchDraft(value,catalogue) {
  if(!value||!Array.isArray(value.rows)||value.rows.length>100||!Array.isArray(value.warnings)||value.warnings.length>20)fail('识别结果格式不正确，请重试。');
  const clipped=(text,n)=>typeof text==='string'?text.slice(0,n):'';
  return {rows:value.rows.map(row=>{
    if(!row||typeof row.source!=='string'||!row.source.trim())fail('识别结果缺少原文，请重试。');
    const product=catalogue.find(p=>p.id===row.productId),unit=product?.units.find(q=>q.unit===row.unit),qty=typeof row.qty==='number'&&Number.isFinite(row.qty)&&row.qty>0&&row.qty<=1e9?row.qty:null;
    return {source:clipped(row.source,500),productId:product?.id||'',unit:unit?.unit||'',qty,reason:clipped(row.reason,300),reviewed:false};
  }),warnings:value.warnings.map(w=>clipped(w,300)).filter(Boolean)};
}

// Suggestions are evidence for a human decision. They never select a store,
// choose a price, or turn a relative date into an absolute delivery day.
export function dispatchTargetCandidates(stores,sources=[]) {
  const result={stores:[],dates:[],relativeDate:false},seenStores=new Set(),seenDates=new Set();
  const deliveryWords='(?:配送|送货|送貨|纳品|納品|交货|交貨|到货|到貨|配達|お届け|delivery\\b|deliver\\b|giao\\s*hàng)';
  const beforeDeliveryDate=new RegExp(deliveryWords+'(?:\\s*(?:日期|予定日時|予定日|予定|日付|时间|時間|日|date\\b|on\\b|for\\b|は|定为|为|是|[:：=]))*\\s*$','i');
  const afterDeliveryDate=new RegExp('^(?:日)?\\s*(?:に|の|は)?\\s*'+deliveryWords,'i');
  for(const item of sources.slice(0,40)) {
    if(typeof item?.text!=='string')continue;
    const text=item.text.slice(0,6000),source=String(item.source||'').slice(0,260);
    for(const line of text.split(/\r?\n/)) {
      const comparable=normalizeSearchText(line),evidence=line.trim().slice(0,300);
      for(const store of stores.filter(store=>!store.deletedAt)) {
        const name=normalizeSearchText(store.name);
        if(name.length<2||!comparable.includes(name)||seenStores.has(store.id))continue;
        seenStores.add(store.id);result.stores.push({storeId:store.id,source,evidence});
      }
      const dateLine=line.normalize('NFKC');
      for(const match of dateLine.matchAll(/\b(20\d{2})[-/.年](\d{1,2})[-/.月](\d{1,2})(?:日)?\b/g)) {
        const date=`${match[1]}-${match[2].padStart(2,'0')}-${match[3].padStart(2,'0')}`,stamp=Date.parse(date+'T00:00:00Z');
        if(!Number.isFinite(stamp)||new Date(stamp).toISOString().slice(0,10)!==date||seenDates.has(date))continue;
        // Require a direct delivery label/date association. A chat timestamp
        // sharing a line with “tomorrow delivery” is only a message timestamp.
        const before=dateLine.slice(0,match.index),after=dateLine.slice(match.index+match[0].length);
        if(!beforeDeliveryDate.test(before)&&!afterDeliveryDate.test(after))continue;
        seenDates.add(date);result.dates.push({deliveryDate:date,source,evidence});
      }
      if(/明天|明日|明後日|hôm nay|ngày mai|ngày kia|后天|後天|今天|今日|周[一二三四五六日天]|週[一二三四五六日天]|星期[一二三四五六日天]|(?:月|火|水|木|金|土|日)曜日|tomorrow|next\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)/i.test(line))result.relativeDate=true;
    }
  }
  result.stores=result.stores.slice(0,20);result.dates=result.dates.slice(0,20);return result;
}

export function dispatchExcludedSources(rows=[]) {
  if(!Array.isArray(rows)||rows.length>100)fail('未纳入本单的明细格式不正确。');
  return rows.map(row=>{
    if(!row||typeof row.source!=='string'||row.source.length>500||typeof row.exclusionReason!=='string'||!row.exclusionReason.trim()||row.exclusionReason.length>300)fail('未纳入本单的明细格式不正确。');
    return {source:row.source,productId:typeof row.productId==='string'?row.productId.slice(0,120):'',unit:typeof row.unit==='string'?row.unit.slice(0,30):'',qty:typeof row.qty==='number'&&Number.isFinite(row.qty)&&row.qty>0?row.qty:null,exclusionReason:row.exclusionReason};
  });
}

export function dispatchRowsToOrder(rows,catalogue) {
  if(!Array.isArray(rows)||!rows.length||rows.length>100)fail('请添加 1～100 行货品。');
  const cart=Object.create(null),units=Object.create(null),expectedQuotes=Object.create(null),priceOverrides=Object.create(null),nameOverrides=Object.create(null),lineNames=Object.create(null),linePrices=Object.create(null),sources=[];
  for(const row of rows) {
    const product=catalogue.find(p=>p.id===row.productId),quote=product?.units.find(q=>q.unit===row.unit);
    if(!product||!quote)fail('请为每一行选择有效商品和单位。');
    if(row.qty==null||row.qty===''||typeof row.qty==='boolean')fail('请填写有效数量。');
    const qty=Number(row.qty),factor=isWeightUnit(row.unit)?1000:1;
    if(!Number.isFinite(qty)||qty<=0||qty>1e9||Math.abs(qty*factor-Math.round(qty*factor))>1e-6)fail('数量须为正数；重量最多三位小数，其他单位使用整数。');
    let price;try{price=dispatchRowPrice(row,quote);}catch(error){fail(error.message);}
    if(price===null||!Number.isFinite(price))fail('存在尚未报价的单位，请先在报价管理中设置。');
    if(units[product.id]&&units[product.id]!==row.unit)fail('同一商品请统一单位后再保存。');
    if(Object.hasOwn(linePrices,product.id)&&linePrices[product.id]!==price)fail('同一商品的本次单价不一致，请统一后再保存。');
    const name=Object.hasOwn(row,'overrideName')?dispatchName(row.overrideName):null;
    if(Object.hasOwn(lineNames,product.id)&&lineNames[product.id]!==name)fail('同一商品的本次品名不一致，请统一后再保存。');
    lineNames[product.id]=name;if(name!==null)nameOverrides[product.id]=name;
    linePrices[product.id]=price;
    if(hasDispatchPrice(row))priceOverrides[product.id]=price;
    cart[product.id]=Math.round(((cart[product.id]||0)+qty)*factor)/factor;units[product.id]=row.unit;
    expectedQuotes[product.id]={...quote};
    sources.push({productId:product.id,unit:row.unit,qty,source:String(row.source||'').slice(0,500)});
  }
  return {cart,units,expectedQuotes,priceOverrides,nameOverrides,sources};
}
