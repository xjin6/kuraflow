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
