import {test} from 'node:test';import assert from 'node:assert/strict';
import {KitchenModel} from '../src/shared/data.js';import {orderSettlement} from '../src/shared/settlement-data.js';
function fixture({unlimited=false,unknown=false}={}){
 const m=Object.create(KitchenModel.prototype);m.save=()=>m.state;
 m.state={products:[{id:'p1',name:'骨',unit:'KG',stockUnlimited:unlimited,stock:unknown?null:70,saleUnits:[{unit:'箱',perBase:1/15}]},{id:'p2',name:'茶',unit:'瓶',stock:5}],stores:[{id:'s1'}],quotePlans:[],inventory:{p1:unknown?null:70,p2:5},storeAllocations:{s1:{p1:30}},orders:[{id:'o',storeId:'s1',stage:'pending',items:[{productId:'p1',productName:'原品名',qty:2,unit:'箱',baseQty:30,perBase:1/15,price:1500,taxBasis:'exclusive',taxRate:.08,packedQty:0},{productId:'p2',qty:1,price:100,unit:'瓶',baseQty:1,taxBasis:'exclusive',taxRate:.08,packedQty:0}]}]};return m;
}
test('whole-line shortage uses saved base conversion, releases quota and lets remaining packed goods ship',()=>{
 const m=fixture(),o=m.state.orders[0];m.setPackingShortage('o','p1',true,0);assert.equal(m.state.inventory.p1,100);assert.equal(m.state.storeAllocations.s1.p1,60);assert.equal(m.getReservedQty('p1'),0);assert.equal(m.orderTotal(o),100);assert.equal(orderSettlement(m,o).gross,108);
 m.setPackLineDone('o','p2',true);m.setStage('o','ready');assert.equal(o.stage,'ready');assert.throws(()=>m.setPackingShortage('o','p1',false,1),/配送流程/);assert.equal(o.items[0].qty,2);
});
test('unlimited and unknown inventory remain distinct while finite allocations are released and restored',()=>{
 for(const options of [{unlimited:true},{unknown:true}]){const m=fixture(options),before=m.state.inventory.p1;m.setPackingShortage('o','p1',true,0);assert.equal(m.state.inventory.p1,before);assert.equal(m.getStock('p1'),null);assert.equal(m.state.storeAllocations.s1.p1,60);m.setPackingShortage('o','p1',false,1);assert.equal(m.state.inventory.p1,before);assert.equal(m.state.storeAllocations.s1.p1,30);assert.equal(m.state.products[0].stockUnlimited,Boolean(options.unlimited));}
});
test('ordinary shortage notes do not remove billable rows or modify inventory',()=>{
 const m=fixture(),o=m.state.orders[0];m.setPackingNote('o','p1','缺货等待补齐','shortage');assert.equal(orderSettlement(m,o).lines.length,2);assert.equal(m.state.inventory.p1,70);assert.equal(o.items[0].shortageExcluded,undefined);
});

test('partial shortage keeps ordered quantity, releases only the shortfall and bills delivered quantity',()=>{
 const m=fixture();m.state.orders[0].items[0].qty=6;m.state.orders[0].items[0].baseQty=90;m.state.inventory.p1=10;m.state.products[0].stock=10;
 m.setPackingShortfall('o','p1',2,0);const line=m.state.orders[0].items[0];assert.equal(line.qty,6);assert.equal(line.shortageQty,2);assert.equal(line.shortageExcluded,false);assert.equal(m.state.inventory.p1,40);assert.equal(m.getReservedQty('p1'),60);
 const record=orderSettlement(m,m.state.orders[0]);assert.equal(record.lines[0].qty,4);assert.equal(record.lines[0].total,6000);m.setPackLineDone('o','p1',true);assert.equal(line.packedQty,4);
 const before=JSON.stringify(m.state);assert.throws(()=>m.setPackingShortfall('o','p1',7,line.packingVersion),/不能超过/);assert.equal(JSON.stringify(m.state),before);
});
test('cancelling a partially short order releases only remaining reservations',()=>{
 const m=fixture();m.state.orders[0].items[0].qty=6;m.state.orders[0].items[0].baseQty=90;m.state.inventory.p1=10;m.state.products[0].stock=10;
 m.setPackingShortfall('o','p1',2,0);m.cancelStoreOrder('o',1);assert.equal(m.state.inventory.p1,100);assert.equal(m.state.orders[0].stage,'cancelled');
});
test('store note-only edit preserves partial shortage and increasing actual delivery rechecks current availability',()=>{
 const m=fixture();const o=m.state.orders[0];o.items[0].qty=6;o.items[0].baseQty=90;m.state.inventory.p1=10;m.state.products[0].stock=10;
 m.setPackingShortfall('o','p1',2,0);m.updateStoreOrder('o',{quantities:{p1:6,p2:1},units:{p1:'箱',p2:'瓶'},note:'只改备注'},1);assert.equal(o.items[0].shortageQty,2);assert.equal(m.state.inventory.p1,40);
 m.state.products[0].deletedAt='now';const before=JSON.stringify(m.state);assert.throws(()=>m.updateStoreOrder('o',{quantities:{p1:5,p2:1},units:{p1:'箱',p2:'瓶'}},2),/已删除/);assert.equal(JSON.stringify(m.state),before);
});
