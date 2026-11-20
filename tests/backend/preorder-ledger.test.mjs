import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {seedTenant,loadState,getState,executeCommand} from '../../backend/repository.js';
import {preorderBalance} from '../../src/shared/preorder-ledger.js';
let runtime,db;
before(async()=>{runtime=new Miniflare(convertV4MiniflareOptions({workers:[{name:'preorder-test',modules:true,script:'export default {fetch(){return new Response("ok")}}',compatibilityDate:'2026-10-08',d1Databases:{DB:'preorder-test'}}]}));db=await runtime.getD1Database('DB');for(const name of (await readdir(new URL('../../backend/migrations/',import.meta.url))).filter(name=>name.endsWith('.sql')).sort())await db.exec((await readFile(new URL('../../backend/migrations/'+name,import.meta.url),'utf8')).replace(/--[^\n]*/g,'').replace(/\s+/g,' '));});
after(async()=>runtime?.dispose());
async function fixture({history=false}={}){
 const tenantId=crypto.randomUUID(),principal={role:'admin',tenantId,userId:'admin-1'},oldId='old-'+tenantId;
 const old={id:oldId,storeId:'s1',deliveryDate:'2025-01-01',submittedAt:'2025-01-01T00:00:00Z',deliveredAt:'2025-01-01T03:00:00Z',stage:'delivered',isDemo:false,origin:'cloud',note:'余额不得从这段备注猜测',editVersion:2,items:[{productId:'p1',productName:'预购商品',unit:'箱',qty:1,packedQty:1,price:1500,taxBasis:'exclusive',taxRate:.08,perBase:1/15,baseQty:15}]};
 const orders=[old,...(history?Array.from({length:105},(_,index)=>({...old,id:'recent-'+index,submittedAt:`2026-11-20T${String(Math.floor(index/60)).padStart(2,'0')}:${String(index%60).padStart(2,'0')}:00Z`,deliveryDate:'2026-11-20',items:[{productId:'p2',productName:'其他商品',unit:'袋',qty:1,packedQty:1,price:100,perBase:1,baseQty:1}]})):[])];
 await seedTenant(db,{tenantId,state:{version:2,products:[{id:'p1',name:'预购商品',unit:'KG',saleUnits:[{unit:'KG',perBase:1},{unit:'箱',perBase:1/15}],stock:100,costPrice:99},{id:'p2',name:'其他商品',unit:'袋',stock:20}],stores:[{id:'s1',name:'测试门店'},{id:'s2',name:'另一门店'}],prices:{s1:{p1:100,p2:100},s2:{p1:100}},quoteMeta:{},unitQuotes:{},orders,documents:[],inventory:{p1:100,p2:20},storeAllocations:{s1:{p1:50}},cart:{},settings:{companyName:'预购测试厨房'}}});
 const run=(type,args,key=crypto.randomUUID(),actor=principal)=>executeCommand(db,actor,{type,args,idempotencyKey:key});
 const create=(unit='KG',totalQty=100,key=crypto.randomUUID())=>run('createPreorderLedger',[{storeId:'s1',productId:'p1',unit,totalQty,reason:'已核对数量'}],key);
 return {tenantId,principal,oldId,run,create,read:async()=>(await loadState(db,tenantId)).state};
}
test('prepurchase commands persist quantity events with real actors and idempotent creation while stock and orders remain unchanged',async()=>{
 const h=await fixture(),before=await h.read(),key=crypto.randomUUID(),created=await h.create('KG',100,key),again=await h.create('KG',100,key);
 assert.equal(again.replayed,true);assert.equal(again.result.id,created.result.id);assert.equal(created.result.createdBy,h.principal.userId);assert.equal(created.result.events[0].actorId,h.principal.userId);assert.equal(created.result.perBase,1);
 const after=await h.read();assert.equal(after.preorderLedgers.length,1);assert.deepEqual(after.inventory,before.inventory);assert.deepEqual(after.storeAllocations,before.storeAllocations);assert.deepEqual(after.orders,before.orders);assert.deepEqual(after.prices,before.prices);
 const store=await getState(db,{...h.principal,role:'store',storeId:'s1'});assert.equal(store.state.preorderLedgers,undefined);
});
test('redeeming an order older than the 100-order snapshot reads the exact saved line without rewriting it',async()=>{
 const h=await fixture({history:true}),before=await h.read();assert.equal(before.orders.some(order=>order.id===h.oldId),false);const savedBefore=await db.prepare('SELECT data_json FROM orders WHERE tenant_id=? AND id=?').bind(h.tenantId,h.oldId).first();
 const created=await h.create(),id=created.result.id,key=crypto.randomUUID(),args=[id,{orderId:h.oldId,lineIndex:0},1];
 const redeemed=await h.run('redeemPreorderLedger',args,key);assert.deepEqual(preorderBalance(redeemed.result),{total:100,adjustments:0,redeemed:15,remaining:85});assert.equal(redeemed.result.events.at(-1).orderUnit,'箱');
 const again=await h.run('redeemPreorderLedger',args,key);assert.equal(again.replayed,true);assert.equal(again.result.version,2);const after=await h.read();assert.equal(after.preorderLedgers[0].events.length,2);assert.deepEqual(after.inventory,before.inventory);assert.deepEqual(after.storeAllocations,before.storeAllocations);
 const savedAfter=await db.prepare('SELECT data_json FROM orders WHERE tenant_id=? AND id=?').bind(h.tenantId,h.oldId).first();assert.equal(savedAfter.data_json,savedBefore.data_json);
 await assert.rejects(h.run('redeemPreorderLedger',[id,{orderId:h.oldId,lineIndex:0},2]),/已登记领用/);
 const second=await h.create('箱',20);await assert.rejects(h.run('redeemPreorderLedger',[second.result.id,{orderId:h.oldId,lineIndex:0},1]),/已登记领用/);
});
test('concurrent quantity adjustments preserve one version and retries preserve a single event',async()=>{
 const h=await fixture(),created=await h.create(),id=created.result.id;
 const results=await Promise.allSettled([h.run('adjustPreorderLedger',[id,{quantity:5,reason:'新增承诺'},1]),h.run('adjustPreorderLedger',[id,{quantity:-2,reason:'取消部分承诺'},1])]);
 assert.equal(results.filter(result=>result.status==='fulfilled').length,1);const failed=results.find(result=>result.status==='rejected');assert.equal(failed.reason.status,409);const after=await h.read();assert.equal(after.preorderLedgers[0].version,2);assert.equal(after.preorderLedgers[0].events.length,2);
 const key=crypto.randomUUID(),args=[id,{quantity:1,reason:'退回并恢复数量'},2],saved=await h.run('adjustPreorderLedger',args,key),replay=await h.run('adjustPreorderLedger',args,key);assert.equal(replay.replayed,true);assert.equal(replay.result.version,saved.result.version);assert.equal((await h.read()).preorderLedgers[0].events.length,3);
});
test('store users, foreign kitchens and mismatched stores cannot consume a ledger or inject a quantity',async()=>{
 const h=await fixture(),other=await fixture(),created=await h.create(),id=created.result.id,otherLedger=await other.create();
 await assert.rejects(h.run('adjustPreorderLedger',[id,{quantity:1,reason:'越权'},1],crypto.randomUUID(),{...h.principal,role:'store',storeId:'s1'}),error=>error.status===403);
 await assert.rejects(h.run('adjustPreorderLedger',[otherLedger.result.id,{quantity:1,reason:'跨厨房'},1]),/不存在/);
 await assert.rejects(h.run('redeemPreorderLedger',[id,{orderId:other.oldId,lineIndex:0},1]),error=>error.status===404);
 await assert.rejects(h.run('redeemPreorderLedger',[id,{orderId:h.oldId,lineIndex:0,quantity:1},1]),/字段不正确/);
 const mismatch=await h.run('createPreorderLedger',[{storeId:'s2',productId:'p1',unit:'KG',totalQty:20,reason:''}]);await assert.rejects(h.run('redeemPreorderLedger',[mismatch.result.id,{orderId:h.oldId,lineIndex:0},1]),/不属于此门店/);
 assert.equal((await h.read()).preorderLedgers.find(row=>row.id===id).version,1);assert.equal((await other.read()).preorderLedgers[0].version,1);
});
