import assert from 'node:assert/strict';
import {test} from 'node:test';
import {KitchenModel} from '../src/shared/data.js';

const deliveryDate = '2026-12-02';
const beforeCutoff = Date.parse('2026-12-02T03:59:59+09:00');
function fixture({unlimited=false,unknown=false,allocation=30}={}) {
  const model = Object.create(KitchenModel.prototype);model.save = () => model.state;model.orderNow = () => beforeCutoff;
  model.state = {
    version:2,products:[{id:'p1',name:'原商品名',spec:'原规格',category:'冷冻品',unit:'KG',stock:unknown?null:100,stockUnlimited:unlimited,saleUnits:[{unit:'KG',perBase:1},{unit:'箱',perBase:.1}]},{id:'p2',name:'第二商品',unit:'袋',category:'常温品',stock:20}],
    stores:[{id:'s1',name:'本店'},{id:'s2',name:'另一门店'}],inventory:{p1:unknown?null:100,p2:20},storeAllocations:{s1:{p1:allocation}},
    prices:{s1:{p1:100,p2:200},s2:{p1:300}},quoteMeta:{s1:{p1:{taxBasis:'exclusive',taxRate:.08},p2:{taxBasis:'inclusive',taxRate:.1}}},unitQuotes:{},quotePlans:[],
    cart:{},cartUnits:{},orders:[],documents:[],priceHistory:[],reminders:[],settings:{},
  };
  const order = model.submitOrder('s1',{p1:3},deliveryDate,'原备注',{p1:'KG'});
  return {model,order};
}
const change=(model,order,quantities,units={p1:'KG',p2:'袋'},note)=>model.updateStoreOrder(order.id,{quantities,units:Object.fromEntries(Object.keys(quantities).map(id=>[id,units[id]])),...(note===undefined?{}:{note})},order.editVersion||0);

test('amendment retains historical line prices and snapshots while additions use their current quote',()=>{
  const {model,order}=fixture();
  model.state.prices.s1.p1=999;model.state.quoteMeta.s1.p1.taxRate=.1;Object.assign(model.getProduct('p1'),{name:'新目录名称',spec:'新规格'});
  const quotes=structuredClone(model.state.prices),original=structuredClone(order.items);
  change(model,order,{p1:5,p2:2});
  assert.equal(order.editVersion,1);assert.equal(order.items[0].price,100);assert.equal(order.items[0].taxRate,.08);assert.equal(order.items[0].productName,'原商品名');assert.equal(order.items[0].spec,'原规格');
  assert.equal(order.items[1].price,200);assert.equal(order.items[1].taxBasis,'inclusive');assert.equal(order.note,'原备注');
  assert.equal(model.state.inventory.p1,95);assert.equal(model.state.inventory.p2,18);assert.equal(model.state.storeAllocations.s1.p1,25);
  assert.deepEqual(order.changeHistory[0].before.items,original);assert.equal(order.changeHistory[0].action,'updated');assert.deepEqual(model.state.prices,quotes);
});

test('removing and reducing lines releases stock and finite quota without touching historical snapshots',()=>{
  const {model,order}=fixture();change(model,order,{p1:5,p2:2});
  change(model,order,{p1:1},undefined,'修改后的备注');
  assert.equal(order.items.length,1);assert.equal(order.items[0].qty,1);assert.equal(model.state.inventory.p1,99);assert.equal(model.state.inventory.p2,20);assert.equal(model.state.storeAllocations.s1.p1,29);
  assert.equal(order.note,'修改后的备注');assert.equal(order.changeHistory.length,2);assert.equal(order.changeHistory[1].before.items.length,2);
});

test('existing units retain original conversion even after the catalogue conversion changes',()=>{
  const {model,order}=fixture();
  change(model,order,{p1:1},{p1:'箱'});assert.equal(order.items[0].baseQty,10);assert.equal(order.items[0].price,1000);
  model.getProduct('p1').saleUnits=[{unit:'KG',perBase:1},{unit:'箱',perBase:.05}];
  change(model,order,{p1:2},{p1:'箱'});
  assert.equal(order.items[0].perBase,.1);assert.equal(order.items[0].baseQty,20);assert.equal(order.items[0].price,1000);assert.equal(model.state.inventory.p1,80);assert.equal(model.state.storeAllocations.s1.p1,10);
});

test('invalid later lines, insufficient stock, unsupported units and empty amendments are atomic',()=>{
  for(const payload of [
    {quantities:{p1:5,p2:1000},units:{p1:'KG',p2:'袋'}},
    {quantities:{p1:5,p2:.5},units:{p1:'KG',p2:'袋'}},
    {quantities:{p1:5,missing:1},units:{p1:'KG'}},
    {quantities:{p1:5},units:{p1:'桶'}},
    {quantities:{p1:0},units:{p1:'KG'}},
    {quantities:{p1:5},units:{p1:'KG'},prices:{p1:0}},
  ]){
    const {model,order}=fixture(),before=structuredClone(model.state);assert.throws(()=>model.updateStoreOrder(order.id,payload,0));assert.deepEqual(model.state,before);
  }
});

test('shared stores cannot consume another store allocation while editing',()=>{
  const {model,order}=fixture({allocation:null});
  model.state.inventory.p1=17;model.state.storeAllocations.s2={p1:17};
  const before=structuredClone(model.state);assert.throws(()=>change(model,order,{p1:4}),/库存|额度/);assert.deepEqual(model.state,before);
  change(model,order,{p1:2});assert.equal(model.state.inventory.p1,18);assert.equal(model.state.storeAllocations.s2.p1,17);
});

test('unknown and unlimited inventory stay distinct but finite store allocations still apply',()=>{
  for(const options of [{unknown:true},{unlimited:true}]){
    const {model,order}=fixture({...options,allocation:10}),storedInventory=model.state.inventory.p1;
    change(model,order,{p1:9});assert.equal(model.state.inventory.p1,storedInventory);assert.equal(model.state.storeAllocations.s1.p1,1);
    const snapshot=structuredClone(model.state);assert.throws(()=>change(model,order,{p1:11}),/额度|库存/);assert.deepEqual(model.state,snapshot);
    model.cancelStoreOrder(order.id,1);assert.equal(model.state.inventory.p1,storedInventory);assert.equal(model.state.storeAllocations.s1.p1,10);assert.equal(model.isStockUnlimited('p1'),!!options.unlimited);
  }
});

test('removed or unquoted products may be reduced but cannot be increased',()=>{
  for(const action of ['delete','unquote']){
    const {model,order}=fixture();
    if(action==='delete')model.deleteProduct('p1');else model.state.prices.s1.p1=null;
    change(model,order,{p1:2});assert.equal(order.items[0].price,100);
    const before=structuredClone(model.state);assert.throws(()=>change(model,order,{p1:3}),/删除|不可订购/);assert.deepEqual(model.state,before);
    change(model,order,{p2:1});assert.equal(model.state.inventory.p1,100);assert.equal(order.items[0].productId,'p2');
  }
});

test('delivery, invalid versions and stale versions block modifications and cancellation',()=>{
  for(const mode of ['delivering','delivered','version','invalid']){
    const {model,order}=fixture();
    if(!['version','invalid'].includes(mode))order.stage=mode;
    const version=mode==='invalid'?null:mode==='version'?4:0,before=structuredClone(model.state);
    assert.throws(()=>model.updateStoreOrder(order.id,{quantities:{p1:2},units:{p1:'KG'}},version));assert.deepEqual(model.state,before);
    assert.throws(()=>model.cancelStoreOrder(order.id,version));assert.deepEqual(model.state,before);
  }
});

test('pending, packing and ready orders may be changed or cancelled after cutoff',()=>{
  for(const stage of ['pending','packing','ready']){
    const {model,order}=fixture();order.stage=stage;model.orderNow=()=>Date.parse('2026-12-02T10:00:00+09:00');
    change(model,order,{p1:2});assert.equal(order.items[0].qty,2);assert.equal(order.stage,stage==='ready'?'packing':stage);
    model.cancelStoreOrder(order.id,1);assert.equal(order.stage,'cancelled');assert.equal(model.state.inventory.p1,100);assert.equal(model.state.storeAllocations.s1.p1,30);
  }
});

test('only changed packing lines reset; ready item changes require explicit completion again',()=>{
  const {model,order}=fixture();change(model,order,{p1:3,p2:1});
  model.setPackLineDone(order.id,'p1',true);model.setPackLineDone(order.id,'p2',true);model.setStage(order.id,'ready');
  const oldVersion=order.items[0].packingVersion,unchanged=structuredClone(order.items[1]);
  change(model,order,{p1:4,p2:1});
  assert.equal(order.stage,'packing');assert.equal(order.items[0].packedQty,0);assert.equal(order.items[0].packingConfirmed,false);assert.equal(order.items[0].packingVersion,oldVersion+1);
  assert.deepEqual(order.items[1],unchanged);assert.throws(()=>model.setStage(order.id,'ready'),/未配齐/);
  model.setPackLineDone(order.id,'p1',true);model.setStage(order.id,'ready');
  change(model,order,{p1:4,p2:1},undefined,'仅修改备注');assert.equal(order.stage,'ready');assert.equal(order.items[0].packingConfirmed,true);
  change(model,order,{p2:1});assert.equal(order.stage,'packing');assert.equal(order.items[0].packingConfirmed,true);
});

test('unchanged shortage rows stay excluded; changed shortage quantity restores and revalidates the full reservation',()=>{
  const {model,order}=fixture();change(model,order,{p1:3,p2:1});model.setPackingShortage(order.id,'p1',true,0);
  assert.equal(model.state.inventory.p1,100);const excluded=structuredClone(order.items[0]);
  change(model,order,{p1:3,p2:1},undefined,'仍然缺货');assert.deepEqual(order.items[0],excluded);assert.equal(model.state.inventory.p1,100);
  change(model,order,{p1:2,p2:1});assert.equal(order.items[0].shortageExcluded,false);assert.equal(order.items[0].packedQty,0);assert.equal(order.items[0].packingConfirmed,false);assert.equal(order.items[0].packingVersion,excluded.packingVersion+1);
  assert.equal(model.state.inventory.p1,98);assert.equal(model.state.storeAllocations.s1.p1,28);
  model.setPackingShortage(order.id,'p1',true,order.items[0].packingVersion);
  model.state.inventory.p1=0;model.state.storeAllocations.s1.p1=0;const before=structuredClone(model.state);
  assert.throws(()=>change(model,order,{p1:1,p2:1}),/库存|额度/);assert.deepEqual(model.state,before);
  change(model,order,{p2:1});assert.equal(model.state.inventory.p1,0);assert.equal(model.state.storeAllocations.s1.p1,0);
});

test('cancelling prepared orders never releases an already excluded shortage row twice',()=>{
  const {model,order}=fixture();change(model,order,{p1:3,p2:1});model.setPackingShortage(order.id,'p1',true,0);
  model.setPackLineDone(order.id,'p2',true);model.setStage(order.id,'ready');
  const oldItems=structuredClone(order.items);model.cancelStoreOrder(order.id,order.editVersion);
  assert.equal(model.state.inventory.p1,100);assert.equal(model.state.inventory.p2,20);assert.equal(model.state.storeAllocations.s1.p1,30);assert.deepEqual(order.items,oldItems);
});

test('removing and later readding a product never reuses an obsolete packing version',()=>{
  const {model,order}=fixture();change(model,order,{p1:3,p2:1});model.setPackLineDone(order.id,'p1',true);
  const version=order.items.find(row=>row.productId==='p1').packingVersion;
  change(model,order,{p2:1});change(model,order,{p1:1,p2:1});
  assert.ok(order.items.find(row=>row.productId==='p1').packingVersion>version);
});

test('cancellation keeps original items and audit history and returns each reservation exactly once',()=>{
  const {model,order}=fixture(),original=structuredClone(order.items);
  model.cancelStoreOrder(order.id,0);
  assert.equal(order.stage,'cancelled');assert.equal(order.editVersion,1);assert.deepEqual(order.items,original);assert.equal(model.state.inventory.p1,100);assert.equal(model.state.storeAllocations.s1.p1,30);assert.equal(model.getReservedQty('p1'),0);
  assert.equal(order.changeHistory[0].action,'cancelled');assert.equal(order.cancelledAt,new Date(beforeCutoff).toISOString());
  const before=structuredClone(model.state);model.cancelStoreOrder(order.id,1);assert.deepEqual(model.state,before);
  assert.throws(()=>model.cancelStoreOrder(order.id,0),/已更新/);assert.throws(()=>model.setStage(order.id,'pending'),/已撤销/);assert.throws(()=>model.remindOrder(order.id),/已撤销/);
});

test('no-op amendments preserve exact reservations, snapshots, version and history',()=>{
  const {model,order}=fixture();
  model.getProduct('p1').saleUnits=[{unit:'KG',perBase:1},{unit:'箱',perBase:.05}];
  model.state.prices.s1.p1=900;
  const before=structuredClone(model.state);change(model,order,{p1:3});assert.deepEqual(model.state,before);
  delete order.items[0].perBase;delete order.items[0].baseQty;
  const legacy=structuredClone(model.state);change(model,order,{p1:3});assert.deepEqual(model.state,legacy);
});

test('changes that cannot decrement a finite allocation at stored precision are rejected atomically',()=>{
  const {model,order}=fixture({unlimited:true,allocation:1000000000});
  model.getProduct('p2').stockUnlimited=true;model.getProduct('p2').saleUnits=[{unit:'袋',perBase:1},{unit:'KG',perBase:1000000}];
  model.state.unitQuotes={s1:{p2:{KG:{price:1,taxBasis:'exclusive',taxRate:.08}}}};
  model.state.storeAllocations.s1.p2=1000000000;
  const before=structuredClone(model.state);
  assert.throws(()=>change(model,order,{p1:3,p2:.001},{p1:'KG',p2:'KG'}),/库存精度/);assert.deepEqual(model.state,before);
});
