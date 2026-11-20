import {test} from 'node:test';
import assert from 'node:assert/strict';
import {dailyOrderSummary,groupDailyOrders,filterDailyOrders,compareOrdersFIFO,todayOrderWork,nextPackingOrder} from '../src/shared/daily-orders.js';
const model={getStore:id=>({id,name:'同名门店'}),getProduct:()=>({name:'当前商品',spec:'当前规格',unit:'KG'}),getUnitQuote:()=>assert.fail('never reprice history')};
const line=(overrides={})=>({productId:'p1',productName:'下单时牛骨',spec:'15KG/箱',unit:'KG',perBase:1,qty:1,price:100,taxBasis:'exclusive',taxRate:.08,...overrides});
const order=(id,overrides={})=>({id,storeId:'s1',deliveryDate:'2026-10-30',submittedAt:'2026-10-29T15:10:00Z',stage:'pending',shipping:0,shippingTax:0,items:[line()],...overrides});

test('daily view combines quantities, retains price tiers and source orders without changing any record',()=>{
 const orders=[order('a',{items:[line({qty:2})]}),order('b',{stage:'packing',items:[line({qty:3,packedQty:2})]}),order('c',{stage:'delivered',items:[line({price:120,packedQty:1})]})],before=structuredClone(orders);
 const result=dailyOrderSummary(model,orders);
 assert.equal(result.orders.length,3);assert.equal(result.summaryLines[0].qty,6);assert.equal(result.summaryLines[0].packedQty,3);assert.equal(result.summaryLines[0].prices.length,2);
 assert.equal(result.lines.length,2);assert.equal(result.lines[0].qty,5);assert.equal(result.lines[1].price,120);assert.equal(result.amount,620);assert.equal(result.tax,49.6);assert.equal(result.gross,669.6);
 assert.deepEqual(result.statuses.map(x=>[x.stage,x.count]),[['pending',1],['packing',1],['delivered',1]]);
 assert.deepEqual(orders,before);assert.equal(result.lines[0].name,'下单时牛骨');assert.equal(result.lines[0].spec,'15KG/箱');
 assert.equal(dailyOrderSummary(model,[...orders,orders[0]]).amount,620);
});
test('store identity, delivery day and demo scope are strict grouping boundaries',()=>{
 const orders=[order('a'),order('b'),order('c',{storeId:'s2'}),order('d',{deliveryDate:'2026-10-31'}),order('e',{isDemo:true})];
 const groups=groupDailyOrders(model,orders);assert.equal(groups.length,4);assert.equal(groups.find(x=>x.store.id==='s1'&&x.day==='2026-10-30'&&!x.order.isDemo).orders.length,2);
 assert.throws(()=>dailyOrderSummary(model,[orders[0],orders[2]]),/同一门店/);assert.throws(()=>dailyOrderSummary(model,[orders[0],orders[3]]),/同一配送日/);
 const invalid=groupDailyOrders(model,[order('x',{deliveryDate:'2026-02-31'}),order('y',{deliveryDate:''})]);assert.equal(invalid.length,2);assert.ok(invalid.every(x=>x.day===''));
});
test('status and ID filters match complete groups, never partial daily quantities',()=>{
 const grouped=groupDailyOrders(model,[order('a'),order('b',{stage:'delivered'})]);
 for(const filter of [{status:'pending'},{query:'b'}]){const rows=filterDailyOrders(grouped,filter);assert.equal(rows.length,1);assert.equal(rows[0].orders.length,2);assert.equal(rows[0].amount,200);}
});
test('equivalent store spellings match without changing original names or truncating a day group',()=>{
 const named={...model,getStore:id=>({id,name:'楊國福 黃金店'})},grouped=groupDailyOrders(named,[order('a'),order('b',{stage:'delivered'})]);
 assert.equal(filterDailyOrders(grouped,{query:'杨国福'}).length,1);const result=filterDailyOrders(grouped,{query:'黄金'});assert.equal(result[0].orders.length,2);assert.equal(result[0].store.name,'楊國福 黃金店');
});
test('different order units and historical specifications stay separate; KG fractions remain exact',()=>{
 const result=dailyOrderSummary(model,[order('a',{items:[line({qty:.125})]}),order('b',{items:[line({qty:.25})]}),order('c',{items:[line({unit:'箱',qty:1,price:1500,perBase:1/15})]})]);
 assert.equal(result.summaryLines.length,2);assert.equal(result.summaryLines[0].qty,.375);assert.equal(result.lines[0].qty,.375);assert.equal(result.summaryLines[1].qty,1);
 assert.equal(dailyOrderSummary(model,[order('a'),order('b',{items:[line({spec:'20KG/箱'})]})]).summaryLines.length,2);
});
test('per-order money and tax rounding are preserved instead of silently recomputing a merged row',()=>{
 const money=dailyOrderSummary(model,[order('a',{items:[line({price:.03,qty:.5})]}),order('b',{items:[line({price:.03,qty:.5})]})]);
 assert.equal(money.amount,.04);assert.equal(money.lines.length,2);assert.equal(money.summaryLines[0].qty,1);
 const tax=dailyOrderSummary(model,[order('a',{items:[line({price:.07})]}),order('b',{items:[line({price:.07})]})]);
 assert.equal(tax.tax,.02);assert.equal(tax.lines.length,2);
});
test('unknown prices, taxes and freight remain unknown with known portions kept separately',()=>{
 const r=dailyOrderSummary(model,[order('a',{shipping:500,shippingTax:40}),order('b',{shipping:null,shippingTax:null,items:[line({price:null,taxRate:null,taxBasis:'unspecified'})]})]);
 assert.equal(r.amount,100);assert.equal(r.gross,null);assert.equal(r.shipping,null);assert.equal(r.shippingTax,null);assert.equal(r.knownShipping,500);assert.equal(r.summaryLines[0].total,null);assert.equal(r.summaryLines[0].knownAmount,100);
});
test('a complete history over 100 orders contributes to the same daily result',()=>{
 const r=dailyOrderSummary(model,Array.from({length:105},(_,i)=>order('history-'+i,{stage:'delivered'})));
 assert.equal(r.orders.length,105);assert.equal(r.summaryLines[0].qty,105);assert.equal(r.amount,10500);assert.equal(r.order.stage,'delivered');
});

test('excluded lines stay in history but never enter merged quantities or reuse the wrong conversion',()=>{
 const original=order('shortage',{items:[line({productId:'excluded',shortageExcluded:true,perBase:100,price:999}),line({productId:'present',perBase:2,price:100})]}),summary=dailyOrderSummary(model,[original]);
 assert.equal(original.items.length,2);assert.equal(summary.lines.length,1);assert.equal(summary.lines[0].productId,'present');assert.equal(summary.lines[0].perBase,2);assert.equal(summary.amount,100);assert.equal(summary.gross,108);
});
test('FIFO uses the oldest outstanding original, stable IDs and unknown timestamps last',()=>{
 const rows=[order('late',{storeId:'s2',submittedAt:'2026-10-29T12:00:00Z'}),order('early',{storeId:'s1',submittedAt:'2026-10-29T09:00:00Z'}),order('append',{storeId:'s1',submittedAt:'2026-10-29T14:00:00Z'}),order('done',{storeId:'s2',stage:'delivered',submittedAt:'2026-10-29T07:00:00Z'}),order('unknown',{storeId:'s3',submittedAt:'',date:'2026-10-01'})];
 const before=structuredClone(rows);assert.deepEqual(groupDailyOrders(model,rows).map(group=>group.store.id),['s1','s2','s3']);assert.deepEqual(rows.slice().sort(compareOrdersFIFO).map(row=>row.id),['done','early','late','append','unknown']);
 assert.deepEqual([order('b'),order('a')].sort(compareOrdersFIFO).map(row=>row.id),['a','b']);assert.deepEqual(rows,before);
});
test('Tokyo new-order dates and fulfillment dates are independent, with demo scope explicit',()=>{
 const rows=[order('yesterday-created',{deliveryDate:'2026-11-20',submittedAt:'2026-11-19T13:00:00Z'}),order('today-created',{deliveryDate:'2026-11-22',submittedAt:'2026-11-19T15:00:00Z'}),order('unknown',{deliveryDate:'2026-11-20',submittedAt:''}),order('delivered',{deliveryDate:'2026-11-20',submittedAt:'2026-11-19T15:00:00Z',stage:'delivered'}),order('demo',{deliveryDate:'2026-11-20',submittedAt:'2026-11-19T15:00:00Z',isDemo:true})];
 const work=todayOrderWork(rows,'2026-11-20');assert.deepEqual(work.newOrders.map(row=>row.id),['delivered','today-created']);assert.deepEqual(work.fulfillmentOrders.map(row=>row.id),['yesterday-created','unknown']);
 assert.equal(todayOrderWork(rows,'2026-11-20',{includeDemo:true}).newOrders.length,3);
});
test('next packing order only selects the same delivery day and demo scope',()=>{
 const current=order('current',{stage:'ready'}),rows=[current,order('foreign-day',{deliveryDate:'2026-10-31'}),order('demo',{isDemo:true}),order('earliest',{storeId:'s2',submittedAt:'2026-10-28T15:00:00Z'}),order('later')];
 assert.equal(nextPackingOrder(rows,current).id,'earliest');assert.equal(nextPackingOrder([current],current),null);
});
test('daily documents preserve saved issuer, public note sources and any split template',()=>{
 const issuer={version:2,issuer:{name:'测试发行方',registrationNumber:'T1234567890123'}},rows=[order('a',{documentIssuer:issuer,documentNote:'客户公开备注',items:[line({packingNote:'内部秘密',category:'饮品'})]}),order('b',{documentIssuer:{issuer:{registrationNumber:'Ｔ１２３４５６７８９０１２３',name:' 测试发行方 ',phone:''},version:99},entrySource:{documentTemplate:'beverage-split'},items:[line({category:'其他'})]})];
 const group=dailyOrderSummary(model,rows);assert.equal(group.issuerConflict,false);assert.equal(group.order.entrySource.documentTemplate,'beverage-split');assert.deepEqual(group.order.documentIssuer,issuer);assert.equal(group.order.documentNote,'a：客户公开备注');assert.doesNotMatch(group.order.documentNote,/内部秘密/);assert.equal(group.lines.length,2,'different saved category snapshots stay on their original sheets');
 group.order.documentIssuer.issuer.name='只改视图';assert.equal(rows[0].documentIssuer.issuer.name,'测试发行方');
});
test('daily templates read the safe top-level field first and retain legacy compatibility',()=>{
 assert.equal(dailyOrderSummary(model,[order('safe',{documentTemplate:'beverage-split'})]).order.entrySource.documentTemplate,'beverage-split');
 assert.equal(dailyOrderSummary(model,[order('explicit',{documentTemplate:'general',entrySource:{documentTemplate:'beverage-split'}})]).order.entrySource.documentTemplate,'general');
 assert.equal(dailyOrderSummary(model,[order('legacy',{entrySource:{documentTemplate:'beverage-split'}})]).order.entrySource.documentTemplate,'beverage-split');
});
test('daily issuer conflicts never pick one historical issuer or replace missing history',()=>{
 const a=order('a',{documentIssuer:{version:1,issuer:{name:'发行方 A'}}}),b=order('b',{documentIssuer:{version:2,issuer:{name:'发行方 B'}}});
 for(const other of [b,order('unknown')]){const group=dailyOrderSummary(model,[a,other]);assert.equal(group.issuerConflict,true);assert.equal(group.order.documentIssuer,undefined);}
 assert.equal(dailyOrderSummary(model,[order('a'),order('b')]).issuerConflict,false);
});
