import test from 'node:test';
import assert from 'node:assert/strict';
import {KitchenModel,DEMO_DATE} from '../../src/shared/data.js';
import {orderSettlement,documentPayable} from '../../src/shared/settlement-data.js';
import {documentRecords,CURRENT_DOCUMENT_ROUNDING_POLICY,orderDocumentRoundingPolicy} from '../../src/shared/document-templates.js';

function fixture(){
  const model=Object.create(KitchenModel.prototype);
  model.storage=null;
  model.state={version:2,products:[{id:'p1',name:'下单时商品',spec:'',category:'常温品',unit:'KG',stock:100}],
    stores:[{id:'s1',name:'测试门店'}],prices:{s1:{p1:100.05}},quoteMeta:{s1:{p1:{taxBasis:'exclusive',taxRate:.08}}},
    orders:[],inventory:{p1:100},storeAllocations:{},cart:{},cartUnits:{},priceHistory:[]};
  return model;
}

test('model tax equals the sum of settled line taxes for exclusive, inclusive and mixed orders',()=>{
  const model=fixture();
  for(const items of [
    Array.from({length:3},()=>({productId:'p1',qty:1,price:100.05,taxBasis:'exclusive',taxRate:.08})),
    Array.from({length:3},()=>({productId:'p1',qty:1,price:.05,taxBasis:'inclusive',taxRate:.1})),
    [{productId:'p1',qty:.125,price:100.05,taxBasis:'exclusive',taxRate:.08},{productId:'p1',qty:1.375,price:29.99,taxBasis:'inclusive',taxRate:.1}],
  ]){
    const order={id:'tax-test',storeId:'s1',items};
    assert.equal(model.orderTax(order),orderSettlement(model,order).tax);
  }
  const order={storeId:'s1',items:Array.from({length:3},()=>({productId:'p1',qty:1,price:100.05,taxBasis:'exclusive',taxRate:.08}))};
  assert.equal(model.orderTax(order),24);
});

test('ordinary orders preserve name, explicitly empty spec and category after catalogue edits',()=>{
  const model=fixture(),order=model.submitOrder('s1',{p1:1},DEMO_DATE,'',{p1:'KG'});
  assert.equal(order.items[0].productName,'下单时商品');assert.equal(order.items[0].spec,'');assert.equal(order.items[0].category,'常温品');
  Object.assign(model.getProduct('p1'),{name:'新名称',spec:'新包装',category:'饮品'});
  const record=orderSettlement(model,order);
  assert.equal(record.lines[0].name,'下单时商品');assert.equal(record.lines[0].spec,'');assert.equal(record.lines[0].category,'常温品');
  assert.equal(documentRecords(record,'beverage-split')[0].kind,'other');
  const legacy=structuredClone(order);delete legacy.items[0].productName;delete legacy.items[0].spec;delete legacy.items[0].category;
  const fallback=orderSettlement(model,legacy);assert.equal(fallback.lines[0].name,'新名称');assert.equal(fallback.lines[0].spec,'新包装');
});

test('unlimited stock requires a real count before becoming finite, without partial mutation',()=>{
  const model=fixture();model.enableUnlimitedStock('p1');const before=structuredClone(model.state);
  for(const action of [()=>model.setStock('p1',null),()=>model.setWarehouseStock('p1',''),()=>model.setWarehouseUnitStock('p1','KG','  ')]){
    assert.throws(action,/当前盘点总量/);assert.deepEqual(model.state,before);
  }
  model.setWarehouseStock('p1',0);assert.equal(model.isStockUnlimited('p1'),false);assert.equal(model.getWarehouseStock('p1'),0);
  model.setWarehouseStock('p1',null);assert.equal(model.getStock('p1'),null);assert.equal(model.isStockUnlimited('p1'),false);
});

test('each delivery document rounds only its final payable and monthly totals use the same daily split rule',async()=>{
 const {documentPayable,settlementSummary}=await import('../../src/shared/settlement-data.js');const m=fixture();
 const make=(id,category)=>orderSettlement(m,{documentRoundingPolicy:CURRENT_DOCUMENT_ROUNDING_POLICY,id,storeId:'s1',deliveryDate:'2026-11-20',stage:'delivered',entrySource:{documentTemplate:'beverage-split'},shipping:0,shippingTax:0,items:[{productId:id,productName:id,category,qty:1,unit:'袋',price:100.5,taxBasis:'exclusive',taxRate:0}]});
 const a=make('a','饮品'),b=make('b','冷冻品');assert.equal(a.lines[0].price,100.5);assert.equal(a.lines[0].total,100.5);assert.equal(documentPayable(a).payableAmount,101);
 const totals=settlementSummary([a,b]);assert.equal(totals.gross,201);assert.equal(totals.payableAmount,202);assert.equal(totals.roundingDelta,1);
 for(const row of [a,b])row.order.entrySource.documentTemplate='general';assert.equal(settlementSummary([a,b]).payableAmount,201);
 assert.equal(documentPayable({...a,gross:null}).payableAmount,null);assert.equal(documentPayable({...a,shipping:100,shippingTax:null}).payableAmount,null);
});

test('monthly payable uses individual notes for conflicting issuers and never substitutes order date for delivery date',async()=>{
 const {settlementSummary}=await import('../../src/shared/settlement-data.js');const m=fixture();
 const make=(id,name,price=100.49,date='2026-11-20')=>orderSettlement(m,{documentRoundingPolicy:CURRENT_DOCUMENT_ROUNDING_POLICY,id,storeId:'s1',date:'2026-11-20',deliveryDate:date,stage:'delivered',documentIssuer:{version:1,issuer:{name}},shipping:0,shippingTax:0,items:[{productId:'p1',qty:1,price,unit:'KG',taxBasis:'exclusive',taxRate:0}]});
 assert.equal(settlementSummary([make('a','A'),make('b','A'),make('c','B',100)]).payableAmount,300);
 assert.equal(settlementSummary([make('a','A',100.49,''),make('b','A',100.49,'')]).payableAmount,200);
 const a=make('a','A'),b=make('b','A');b.order.documentIssuer={version:99,issuer:{name:' A ',address:''}};assert.equal(settlementSummary([a,b]).payableAmount,201);
});

test('settlement search retains the complete matched delivery-day group and its payable, without crossing stores or demo scope',async()=>{
 const {settlementOrders,settlementSummary}=await import('../../src/shared/settlement-data.js');const m=fixture();
 m.state.stores.push({id:'s2',name:'另一门店'});m.state.stores[0].name='楊國福';
 const make=(id,extra={})=>({documentRoundingPolicy:CURRENT_DOCUMENT_ROUNDING_POLICY,id,storeId:'s1',deliveryDate:'2026-11-20',stage:'delivered',items:[{productId:'p1',qty:1,unit:'KG',price:100.5,taxBasis:'exclusive',taxRate:0}],...extra});
 m.state.orders=[make('match-A'),make('sibling-B'),make('other-store',{storeId:'s2'}),make('next-day',{deliveryDate:'2026-11-21'}),make('demo',{isDemo:true}),make('cancelled',{stage:'cancelled'}),make('unknown-A',{deliveryDate:''}),make('unknown-B',{deliveryDate:''})];
 const selected=settlementOrders(m,{query:'match-A'});
 assert.deepEqual(selected.map(o=>o.id).sort(),['match-A','sibling-B']);
 assert.equal(settlementSummary(selected.map(o=>orderSettlement(m,o))).payableAmount,201);
 assert.deepEqual(settlementOrders(m,{query:'unknown-A'}).map(o=>o.id),['unknown-A']);
 assert.deepEqual(settlementOrders(m,{query:'杨国福',month:'2026-11'}).map(o=>o.id).sort(),['match-A','next-day','sibling-B']);
 assert.deepEqual(settlementOrders(m,{query:'demo',includeDemo:true}).map(o=>o.id),['demo']);
});


test('unmarked historical orders preserve exact totals while new policy uses .49/.50/.51 half-up boundaries',async()=>{
 const {documentPayable}=await import('../../src/shared/settlement-data.js');const m=fixture();
 for(const [exact,rounded] of [[100.49,100],[100.5,101],[100.51,101]]){
  const old=orderSettlement(m,{id:'legacy',storeId:'s1',stage:'delivered',items:[{productId:'p1',qty:1,price:exact,taxBasis:'exclusive',taxRate:0}]});const before=structuredClone(old);
  assert.deepEqual(documentPayable(old),{exactPayable:exact,payableAmount:exact,roundingDelta:0});assert.deepEqual(old,before);
  const fresh={...old,order:{...old.order,documentRoundingPolicy:CURRENT_DOCUMENT_ROUNDING_POLICY}};assert.equal(documentPayable(fresh).payableAmount,rounded);assert.equal(fresh.lines[0].price,exact);
 }
 assert.equal(orderDocumentRoundingPolicy({documentRoundingPolicy:'unknown'}),'legacy-exact-v1');
});

test('mixed historical/new policies reject a combined note and monthly totals match individually exportable notes',async()=>{
 const {dailyDocumentTotals,documentPayable}=await import('../../src/shared/settlement-data.js'),{dailyOrderSummary}=await import('../../src/shared/daily-orders.js');const m=fixture();
 const make=(id,policy)=>({id,storeId:'s1',deliveryDate:'2026-11-20',stage:'delivered',...(policy?{documentRoundingPolicy:policy}:{}),items:[{productId:'p1',productName:'Synthetic',category:'饮品',unit:'KG',qty:1,price:100.5,taxBasis:'exclusive',taxRate:0}]});
 const orders=[make('legacy'),make('new',CURRENT_DOCUMENT_ROUNDING_POLICY)],before=structuredClone(orders),record=dailyOrderSummary(m,orders);
 assert.equal(record.roundingPolicyConflict,true);assert.equal(documentPayable(record).payableAmount,null);
 const totals=dailyDocumentTotals(orders.map(o=>orderSettlement(m,o)));assert.equal(totals.payableAmount,201.5);assert.equal(totals.exactPayable,201);assert.equal(totals.roundingDelta,.5);assert.equal(totals.documentCount,2);assert.deepEqual(orders,before);
 const oldOnly=[make('a'),make('b')];assert.equal(dailyOrderSummary(m,oldOnly).roundingPolicyConflict,false);assert.equal(dailyDocumentTotals(oldOnly.map(o=>orderSettlement(m,o))).payableAmount,201);
});

test('legacy beverage split retains decimals and local new orders receive an explicit policy marker',()=>{
 const m=fixture(),old=orderSettlement(m,{id:'legacy-split',storeId:'s1',stage:'delivered',items:[{productId:'a',category:'饮品',qty:1,price:100.5,taxBasis:'exclusive',taxRate:0},{productId:'b',category:'冷冻品',qty:1,price:100.5,taxBasis:'exclusive',taxRate:0}]});
 const entries=documentRecords(old,'beverage-split');assert.equal(entries.length,2);assert.ok(entries.every(e=>orderDocumentRoundingPolicy(e.record.order)==='legacy-exact-v1'));assert.ok(entries.every(e=>documentPayable(e.record).payableAmount===100.5));
 const saved=m.submitOrder('s1',{p1:1},DEMO_DATE,'',{p1:'KG'});assert.equal(saved.documentRoundingPolicy,CURRENT_DOCUMENT_ROUNDING_POLICY);
});
