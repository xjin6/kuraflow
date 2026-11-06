import assert from 'node:assert/strict';
import {test,before,after} from 'node:test';
import {readFile,readdir} from 'node:fs/promises';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {executeCommand,seedTenant,loadState,getState,getOrderHistory} from '../../backend/repository.js';
import {storeDeliveryDeadline} from '../../src/shared/store-order-policy.js';

let runtime,db;
before(async()=>{
  runtime=new Miniflare(convertV4MiniflareOptions({workers:[{name:'store-order-tests',modules:true,script:'export default {fetch(){return new Response("ok")}}',compatibilityDate:'2026-10-08',d1Databases:{DB:'store-order'}}]}));
  db=await runtime.getD1Database('DB');
  for(const name of (await readdir(new URL('../../backend/migrations/',import.meta.url))).filter(name=>name.endsWith('.sql')).sort())await db.exec((await readFile(new URL('../../backend/migrations/'+name,import.meta.url),'utf8')).replace(/--[^\n]*/g,'').replace(/\s+/g,' '));
});
after(async()=>runtime?.dispose());
const day='2099-12-01',beforeCutoff=storeDeliveryDeadline(day)-1000;
const cmd=(type,args,expectedQuotes)=>({type,args,idempotencyKey:crypto.randomUUID(),...(expectedQuotes?{expectedQuotes}:{})});
const q={unit:'箱',price:100,taxBasis:'exclusive',taxRate:.08,perBase:1};
async function setup(){
 const tenantId=crypto.randomUUID(),admin={role:'admin',tenantId,userId:'admin-test'},store={role:'store',tenantId,userId:'store-test',storeId:'s1'};
 await seedTenant(db,{tenantId,state:{version:2,products:[{id:'p1',name:'合成商品甲',category:'冷冻品',unit:'箱',spec:'合成规格',stock:20},{id:'p2',name:'合成商品乙',category:'常温品',unit:'箱',stock:20}],stores:[{id:'s1',name:'合成门店甲'},{id:'s2',name:'合成门店乙'}],orders:[],documents:[],inventory:{p1:20,p2:20},prices:{s1:{p1:100,p2:100},s2:{p1:100,p2:100}},quoteMeta:{s1:{p1:q,p2:q},s2:{p1:q,p2:q}},storeAllocations:{s1:{p1:10,p2:10}},settings:{companyName:'合成测试厨房'}}});
 return {admin,store,tenantId,submit:(date=day)=>executeCommand(db,store,cmd('submitOrder',['s1',{p1:2},date,'',{p1:'箱'}],{p1:q})),state:()=>loadState(db,tenantId)};
}
test('JST 03:59:59 accepts delivery-day order; 04:00 rejects, next day remains orderable',async t=>{
 t.mock.timers.enable({apis:['Date'],now:beforeCutoff});const h=await setup();
 const first=await h.submit();assert.equal(first.result.deliveryDate,day);assert.equal(first.state.inventory.p1,8);
 t.mock.timers.setTime(beforeCutoff+1000);
 await assert.rejects(h.submit(),{status:409,code:'ORDER_CUTOFF'});
 await h.submit('2099-12-02');
 assert.equal((await h.state()).state.orders.length,2);
});
test('amendment preserves saved price and original order ID, adjusts stock/quotas, and hides internal history',async t=>{
 t.mock.timers.enable({apis:['Date'],now:beforeCutoff});const h=await setup(),order=(await h.submit()).result;
 await executeCommand(db,h.admin,cmd('setUnitQuote',['s1','p1','箱',999,'exclusive',.1]));
 const change=cmd('updateStoreOrder',[order.id,{quantities:{p1:3,p2:1},units:{p1:'箱',p2:'箱'},note:'新增一项'},0],{p2:q});
 const result=await executeCommand(db,h.store,change);
 assert.equal(result.result.id,order.id);assert.equal(result.result.items[0].price,100);assert.equal(result.result.items[0].taxRate,.08);assert.equal(result.result.editVersion,1);
 assert.equal(result.result.changeHistory,undefined);assert.equal(result.result.updatedBy,undefined);
 let saved=(await h.state()).state;
 assert.equal(saved.inventory.p1,17);assert.equal(saved.inventory.p2,19);assert.equal(saved.storeAllocations.s1.p1,7);assert.equal(saved.storeAllocations.s1.p2,9);
 assert.equal(saved.orders[0].changeHistory[0].before.items[0].qty,2);assert.equal(saved.orders[0].changeHistory[0].actorId,h.store.userId);
 const keyRetry=await executeCommand(db,h.store,change);assert.equal(keyRetry.replayed,true);assert.equal((await h.state()).revision,result.revision);
 await assert.rejects(executeCommand(db,h.store,cmd('updateStoreOrder',[order.id,{quantities:{p1:1},units:{p1:'箱'},note:''},0],{})),{status:409});
 await executeCommand(db,h.store,cmd('updateStoreOrder',[order.id,{quantities:{p1:1},units:{p1:'箱'},note:''},1],{}));
 saved=(await h.state()).state;assert.equal(saved.inventory.p1,19);assert.equal(saved.inventory.p2,20);assert.equal(saved.storeAllocations.s1.p2,10);
});
test('new-line price mismatch, overstock, foreign store and forged payloads leave records unchanged',async t=>{
 t.mock.timers.enable({apis:['Date'],now:beforeCutoff});const h=await setup(),order=(await h.submit()).result,prior=await h.state();
 const edit=()=>cmd('updateStoreOrder',[order.id,{quantities:{p1:2,p2:1},units:{p1:'箱',p2:'箱'},note:''},0],{p2:q});
 const bad=edit();bad.expectedQuotes.p2={...q,price:200};await assert.rejects(executeCommand(db,h.store,bad),{code:'QUOTE_CHANGED'});
 const excessive=edit();excessive.args[1].quantities.p2=99;await assert.rejects(executeCommand(db,h.store,excessive));
 await assert.rejects(executeCommand(db,{...h.store,storeId:'s2'},edit()),{status:404});
 const other=await setup();await assert.rejects(executeCommand(db,other.store,edit()),{status:404});
 const forged=edit();forged.args[1].price=1;await assert.rejects(executeCommand(db,h.store,forged),{status:400});
 await assert.rejects(executeCommand(db,h.admin,edit()),{status:403});assert.deepEqual(await h.state(),prior);
});
test('cancel keeps history, releases once, cannot be resurrected and remains replayable after cutoff',async t=>{
 t.mock.timers.enable({apis:['Date'],now:beforeCutoff});const h=await setup(),order=(await h.submit()).result;
 const cancel=cmd('cancelStoreOrder',[order.id,0]);const result=await executeCommand(db,h.store,cancel);
 assert.equal(result.result.stage,'cancelled');assert.equal(result.result.items.length,1);assert.equal(result.result.cancelledBy,undefined);
 assert.equal((await h.state()).state.inventory.p1,20);assert.equal((await h.state()).state.storeAllocations.s1.p1,10);
 const history=await getOrderHistory(db,h.store,{revision:result.revision});assert.equal(history.orders[0].stage,'cancelled');assert.equal(history.orders[0].changeHistory,undefined);
 t.mock.timers.setTime(beforeCutoff+1000);
 assert.equal((await executeCommand(db,h.store,cancel)).replayed,true);assert.equal((await h.state()).revision,result.revision);
 await assert.rejects(executeCommand(db,h.admin,cmd('setStage',[order.id,'packing'])));
});
test('packing and ready orders remain editable after cutoff; stale packing and departed edits are rejected',async t=>{
 t.mock.timers.enable({apis:['Date'],now:beforeCutoff});const h=await setup(),order=(await h.submit()).result;
 await executeCommand(db,h.admin,cmd('setStage',[order.id,'packing']));
 await executeCommand(db,h.admin,cmd('setPackLineDone',[order.id,'p1',true]));
 await executeCommand(db,h.admin,cmd('setStage',[order.id,'ready']));
 t.mock.timers.setTime(beforeCutoff+3600000);
 const edited=await executeCommand(db,h.store,cmd('updateStoreOrder',[order.id,{quantities:{p1:3},units:{p1:'箱'},note:''},0],{}));
 assert.equal(edited.result.stage,'packing');assert.equal(edited.result.items[0].packingConfirmed,false);
 const prior=await h.state();
 await assert.rejects(executeCommand(db,h.admin,{...cmd('setPackLineDone',[order.id,'p1',true]),expectedOrderVersion:0}),{code:'ORDER_CHANGED'});assert.deepEqual(await h.state(),prior);
 await executeCommand(db,h.admin,{...cmd('setPackLineDone',[order.id,'p1',true]),expectedOrderVersion:1});
 await executeCommand(db,h.admin,{...cmd('setStage',[order.id,'ready']),expectedOrderVersion:1});
 await executeCommand(db,h.admin,{...cmd('setStage',[order.id,'delivering']),expectedOrderVersion:1});
 const departed=await h.state();await assert.rejects(executeCommand(db,h.store,cmd('cancelStoreOrder',[order.id,1])),{status:409});assert.deepEqual(await h.state(),departed);
});
test('cancelling a ready order after cutoff releases stock and archives original packed lines',async t=>{
 t.mock.timers.enable({apis:['Date'],now:beforeCutoff});const h=await setup(),order=(await h.submit()).result;
 await executeCommand(db,h.admin,cmd('setStage',[order.id,'packing']));await executeCommand(db,h.admin,cmd('setPackLineDone',[order.id,'p1',true]));await executeCommand(db,h.admin,cmd('setStage',[order.id,'ready']));
 t.mock.timers.setTime(beforeCutoff+3600000);const cancelled=await executeCommand(db,h.store,cmd('cancelStoreOrder',[order.id,0]));
 assert.equal(cancelled.result.stage,'cancelled');assert.equal((await h.state()).state.inventory.p1,20);assert.equal((await h.state()).state.orders[0].changeHistory[0].before.stage,'ready');
});
test('crossing cutoff while awaiting final authorization leaves no order or audit',async t=>{
 t.mock.timers.enable({apis:['Date'],now:beforeCutoff});const h=await setup();
 await assert.rejects(executeCommand(db,h.store,cmd('submitOrder',['s1',{p1:1},day,'',{p1:'箱'}],{p1:q}),{beforeCommit:()=>t.mock.timers.setTime(beforeCutoff+1000)}),{code:'ORDER_CUTOFF'});
 assert.equal((await h.state()).state.orders.length,0);assert.equal((await h.state()).revision,0);
 assert.equal((await db.prepare('SELECT COUNT(*) n FROM business_audit_log WHERE tenant_id=?').bind(h.tenantId).first()).n,0);
});
test('database clock independently blocks a late commit even if application clock is stale',async t=>{
 const yesterday=new Date(Date.now()-86400000).toISOString().slice(0,10);
 t.mock.timers.enable({apis:['Date'],now:storeDeliveryDeadline(yesterday)-1000});const h=await setup();
 await assert.rejects(h.submit(yesterday),{status:409});assert.equal((await h.state()).state.orders.length,0);assert.equal((await h.state()).revision,0);
});
test('concurrent edits of one version commit only once',async t=>{
 t.mock.timers.enable({apis:['Date'],now:beforeCutoff});const h=await setup(),order=(await h.submit()).result;
 const changes=quantity=>cmd('updateStoreOrder',[order.id,{quantities:{p1:quantity},units:{p1:'箱'},note:''},0],{});
 const results=await Promise.allSettled([executeCommand(db,h.store,changes(3)),executeCommand(db,h.store,changes(4))]);
 assert.equal(results.filter(result=>result.status==='fulfilled').length,1);assert.equal((await h.state()).state.orders[0].editVersion,1);
});
