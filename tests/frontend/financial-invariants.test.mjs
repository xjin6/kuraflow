import test from 'node:test';
import assert from 'node:assert/strict';
import {KitchenModel,DEMO_DATE} from '../../src/shared/data.js';
import {orderSettlement} from '../../src/shared/settlement-data.js';
import {documentRecords} from '../../src/shared/document-templates.js';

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
