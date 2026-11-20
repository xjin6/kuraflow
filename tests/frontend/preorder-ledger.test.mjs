import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createQuantityLedger,adjustQuantityLedger,redeemQuantityLedger,preorderBalance,preorderDeliveryQuantity} from '../../src/shared/preorder-ledger.js';
const meta=(id='event-1')=>({id:'ledger-1',eventId:id,actorId:'staff-1',at:'2026-11-20T01:02:03Z'});
const fresh=(extra={})=>createQuantityLedger({storeId:'s1',productId:'p1',productName:'预购商品',unit:'件',perBase:1,totalQty:100,reason:'已核对数量',...extra},meta('created'));
const delivered=(id='o1',qty=2,extra={})=>({id,storeId:'s1',stage:'delivered',isDemo:false,deliveryDate:'2026-11-20',items:[{productId:'p1',qty,unit:'件',perBase:1,baseQty:qty,...extra}]});
test('100 prepurchased units are reduced by explicitly selected delivered lines, never notes or other orders',()=>{
 const ledger=fresh(),order=delivered();order.note='还剩50件，缺货10件';const next=redeemQuantityLedger(ledger,order,0,1,meta('delivery1'),[ledger]);
 assert.deepEqual(preorderBalance(next),{total:100,adjustments:0,redeemed:2,remaining:98});assert.equal(ledger.events.length,1);assert.equal(order.items[0].qty,2);assert.equal(next.events[1].orderId,'o1');assert.equal(next.events[1].actorId,'staff-1');
 const after=redeemQuantityLedger(next,delivered('o2',1),0,2,meta('delivery2'),[next]);assert.equal(preorderBalance(after).remaining,97);assert.equal(after.version,3);
});
test('only actual delivered quantity is redeemed after a structured shortage',()=>{
 const ledger=fresh(),order=delivered('partial',6,{shortageQty:2});assert.equal(preorderDeliveryQuantity(ledger,order,0),4);
 const next=redeemQuantityLedger(ledger,order,0,1,meta(),[]);assert.equal(next.events.at(-1).orderQty,4);assert.equal(preorderBalance(next).remaining,96);
 assert.throws(()=>redeemQuantityLedger(ledger,delivered('empty',6,{shortageExcluded:true}),0,1,meta()),/没有可登记/);
});
test('historical perBase factors convert units and missing or fractional conversions are blocked',()=>{
 const ledger=fresh({unit:'KG',perBase:1,totalQty:100}),box=delivered('box',2,{unit:'箱',perBase:1/15,baseQty:30});
 assert.equal(preorderDeliveryQuantity(ledger,box,0),30);
 const historical=delivered('base',2,{unit:'箱',perBase:undefined,baseQty:30});assert.equal(preorderDeliveryQuantity(ledger,historical,0),30);
 assert.throws(()=>preorderDeliveryQuantity(ledger,delivered('unknown',2,{unit:'箱',perBase:undefined,baseQty:undefined}),0),/缺少已保存/);
 const boxes=fresh({unit:'箱',perBase:1/15,totalQty:100});assert.throws(()=>preorderDeliveryQuantity(boxes,delivered('kg',1,{unit:'KG',perBase:1,baseQty:1}),0),/台账单位精度/);
});
test('a delivered line cannot be redeemed twice, including under another unit ledger',()=>{
 const one=fresh(),saved=redeemQuantityLedger(one,delivered(),0,1,meta('use-1'),[one]);
 assert.throws(()=>redeemQuantityLedger(saved,delivered(),0,2,meta('use-2'),[saved]),/已登记领用/);
 const other={...fresh({unit:'箱',perBase:1}),id:'ledger-2'};assert.throws(()=>redeemQuantityLedger(other,delivered(),0,1,meta('use-3'),[saved,other]),/已登记领用/);
});
test('cancelled, pending, demo, cross-store and mismatched-product orders never alter a ledger',()=>{
 const ledger=fresh();for(const change of [{stage:'cancelled'},{stage:'pending'},{isDemo:true},{storeId:'s2'},{items:[{productId:'p2',qty:1,unit:'件',perBase:1}]}])assert.throws(()=>redeemQuantityLedger(ledger,{...delivered(),...change},0,1,meta()));
 assert.deepEqual(preorderBalance(ledger),{total:100,adjustments:0,redeemed:0,remaining:100});
});
test('quantity adjustments record reasons and cannot create negative balances',()=>{
 const ledger=fresh(),less=adjustQuantityLedger(ledger,{quantity:-20,reason:'取消20件承诺'},1,meta('adjust1'));
 const returned=adjustQuantityLedger(less,{quantity:2,reason:'实物退回并确认恢复额度'},2,meta('adjust2'));
 assert.deepEqual(preorderBalance(returned),{total:100,adjustments:-18,redeemed:0,remaining:82});assert.equal(returned.events.at(-1).reason,'实物退回并确认恢复额度');
 for(const changes of [{quantity:1,reason:''},{quantity:-101,reason:'无余额'},{quantity:0,reason:'零'},{quantity:1.5,reason:'半件'}])assert.throws(()=>adjustQuantityLedger(ledger,changes,1,meta()));
});
test('concurrent versions and over-redemption fail before producing a changed copy',()=>{
 const ledger=fresh({totalQty:1});assert.throws(()=>redeemQuantityLedger(ledger,delivered(),0,1,meta()),/超过预购余额/);assert.throws(()=>adjustQuantityLedger(ledger,{quantity:1,reason:'追加'},0,meta()),error=>error.status===409);assert.throws(()=>redeemQuantityLedger(ledger,delivered('one',1),0,0,meta()),error=>error.status===409);assert.equal(ledger.version,1);
});
test('creation validates quantity, scope tuple and frozen conversion without trusting user notes',()=>{
 const ledger=fresh();assert.throws(()=>createQuantityLedger({...ledger,reason:'再来100件'},meta(),[ledger]),/已有预购台账/);
 for(const totalQty of [0,-1,'',true,1.1,Infinity])assert.throws(()=>fresh({totalQty}));assert.throws(()=>fresh({perBase:0}),/单位换算/);assert.equal(preorderBalance(fresh({unit:'KG',totalQty:1.001})).remaining,1.001);
});

test('scaled integer arithmetic preserves the final gram after large adjustments',()=>{
 const ledger=fresh({unit:'KG',totalQty:1000000000}),reduced=adjustQuantityLedger(ledger,{quantity:-999999999.999,reason:'修正数量'},1,meta('reduce'));
 assert.equal(preorderBalance(reduced).remaining,.001);const extra=adjustQuantityLedger(reduced,{quantity:.001,reason:'退回1克'},2,meta('return'));assert.equal(preorderBalance(extra).remaining,.002);
 const used=redeemQuantityLedger(extra,delivered('grams',.002,{unit:'KG',perBase:1,baseQty:.002}),0,3,meta('use-grams'));assert.equal(preorderBalance(used).remaining,0);
});
