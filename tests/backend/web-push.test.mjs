import assert from 'node:assert/strict';
import {after,before,test} from 'node:test';
import {readFile,readdir} from 'node:fs/promises';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {KitchenModel} from '../../src/shared/data.js';
import {seedTenant,executeCommand} from '../../backend/repository.js';
import {subscribePush,dispatchCommittedPushes,enqueueCommittedPushes,enqueuePlatformPushes,enqueuePushRecovery,handlePushQueue,getPushConfig,pushInternals} from '../../backend/web-push.js';
import {handleAccounts} from '../../backend/accounts.js';
import {hashToken} from '../../backend/auth.js';
import {disablePushSubscriptionsStatement} from '../../backend/portal-features.js';

let runtime,db;
const origin='https://push.kuraflow.test';
const vapid={PUBLIC_ORIGIN:origin,VAPID_PUBLIC_KEY:'B'+'A'.repeat(86),VAPID_PRIVATE_KEY:'A'.repeat(43)};
const key='B'+'C'.repeat(86),auth='D'.repeat(22);
const nextDelivery=()=>new Date(Date.now()+9*3600000+86400000).toISOString().slice(0,10);

before(async()=>{
  runtime=new Miniflare(convertV4MiniflareOptions({workers:[{name:'push-test',modules:true,script:'export default {fetch(){return new Response("ok")}}',compatibilityDate:'2026-10-08',d1Databases:{DB:'push-test'}}]}));
  db=await runtime.getD1Database('DB');
  for(const file of (await readdir(new URL('../../backend/migrations/',import.meta.url))).filter(file=>file.endsWith('.sql')).sort()){
    const sql=await readFile(new URL('../../backend/migrations/'+file,import.meta.url),'utf8');
    await db.exec(sql.replace(/--[^\n]*/g,'').replace(/\s+/g,' '));
  }
});
after(async()=>runtime?.dispose());

async function setup(id){
  const model=new KitchenModel();model.storage=null;model.save=()=>model.state;
  model.state.products=[];model.state.orders=[];model.state.documents=[];model.state.inventory={};model.state.prices={};model.state.quoteMeta={};model.state.reminders=[];
  model.state.stores=[{id:'store-a',name:'安全门店'}];
  const product=model.addProduct({name:'测试商品',category:'冷冻品',unit:'箱',stock:20,basePrice:100});
  await seedTenant(db,{tenantId:id,state:model.state});
  await db.prepare("INSERT INTO organizations(tenant_id,code,plan,active,admin_limit,store_limit,created_at) VALUES(?,?,'标准版',1,3,3,?)").bind(id,'ORG-'+id,Math.floor(Date.now()/1000)).run();
  const admin={tenantId:id,storeId:null,userId:'admin-'+id,role:'admin',accountRole:'owner',version:0,displayName:'管理人员'};
  const store={tenantId:id,storeId:'store-a',userId:'store-'+id,role:'store',accountRole:'owner',version:0,displayName:'门店人员'};
  for(const principal of [admin,store])await db.prepare(`INSERT INTO staff_accounts(id,login_id,tenant_id,store_id,role,account_role,name,contact,status,version,created_at)
    VALUES(?,?,?,?,?,'owner',?,?,'active',0,?)`).bind(principal.userId,'master:'+principal.userId,id,principal.storeId,principal.role,principal.displayName,'',Math.floor(Date.now()/1000)).run();
  return {admin,store,product};
}

async function session(principal,suffix='a'){
  const hash=(suffix.repeat(64)).slice(0,64);
  await db.prepare('INSERT INTO account_sessions(hash,account_id,expires,version) VALUES(?,?,?,0)').bind(hash,principal.userId,Math.floor(Date.now()/1000)+3600).run();
  return {hash,guard:{sql:'EXISTS(SELECT 1 FROM account_sessions WHERE hash=? AND account_id=?)',params:[hash,principal.userId]}};
}

const subscription=(name,locale='zh-CN')=>({deviceId:'device-'+name,locale,subscription:{endpoint:`https://fcm.googleapis.com/fcm/send/${name}`,expirationTime:null,keys:{p256dh:key,auth}}});

test('config and subscriptions are feature-scoped, session-bound and reject arbitrary endpoints',async()=>{
  const context=await setup('push-config'),adminSession=await session(context.admin,'1');
  assert.deepEqual(await getPushConfig({...vapid,DB:db},context.admin),{supported:true,configured:true,enabled:true,publicKey:vapid.VAPID_PUBLIC_KEY});
  await assert.rejects(subscribePush({...vapid,DB:db},context.admin,{...subscription('bad'),subscription:{...subscription('bad').subscription,endpoint:'https://example.com/push'}},{writeGuard:adminSession.guard}),{code:'PUSH_SERVICE_UNSUPPORTED'});
  await subscribePush({...vapid,DB:db},context.admin,subscription('admin','en-US'),{writeGuard:adminSession.guard});
  const saved=await db.prepare('SELECT id,user_id,tenant_id,store_id,portal,session_hash,locale,endpoint_hash,tenant_cursor,platform_start_cursor,platform_cursor FROM push_subscriptions').first();
  assert.equal(saved.user_id,context.admin.userId);assert.equal(saved.tenant_id,context.admin.tenantId);assert.equal(saved.store_id,null);assert.equal(saved.portal,'admin');assert.equal(saved.session_hash,adminSession.hash);assert.equal(saved.locale,'en');
  assert.equal(saved.endpoint_hash.length,64);assert.notEqual(saved.endpoint_hash,subscription('admin').subscription.endpoint);
  await db.prepare(`INSERT INTO notification_events(tenant_id,event_key,kind,title,body,target_type,target_id,product_id,is_demo,created_at,actor_name)
    VALUES(?,?,'stock_low','库存不足','测试','product',?,?,0,?,'')`).bind(context.admin.tenantId,'resync-event',context.product.id,context.product.id,new Date().toISOString()).run();
  const eventId=(await db.prepare("SELECT id FROM notification_events WHERE tenant_id=? AND event_key='resync-event'").bind(context.admin.tenantId).first()).id;
  await db.prepare("INSERT INTO push_deliveries(subscription_id,event_scope,event_id,status,attempts,updated_at,delivered_at) VALUES(?,'tenant',?,'delivered',1,?,?)")
    .bind(saved.id,eventId,new Date().toISOString(),new Date().toISOString()).run();
  await subscribePush({...vapid,DB:db},context.admin,{...subscription('admin','vi-VN'),deviceId:'device-new-storage'},{writeGuard:adminSession.guard});
  const refreshed=await db.prepare('SELECT id,device_id,locale,tenant_cursor,platform_start_cursor,platform_cursor FROM push_subscriptions WHERE endpoint_hash=?').bind(saved.endpoint_hash).first();
  assert.deepEqual(refreshed,{id:saved.id,device_id:'device-new-storage',locale:'vi',tenant_cursor:saved.tenant_cursor,platform_start_cursor:saved.platform_start_cursor,platform_cursor:saved.platform_cursor});
  assert.equal((await db.prepare('SELECT count(*) AS n FROM push_deliveries WHERE subscription_id=?').bind(saved.id).first()).n,1);
});

test('committed events push once, localize store-safe text and never expose management body',async()=>{
  const context=await setup('push-delivery'),adminSession=await session(context.admin,'2'),storeSession=await session(context.store,'3');
  await subscribePush({...vapid,DB:db},context.admin,subscription('delivery-admin','en-US'),{writeGuard:adminSession.guard});
  await subscribePush({...vapid,DB:db},context.store,subscription('delivery-store','ja-JP'),{writeGuard:storeSession.guard});
  let committed;
  await executeCommand(db,context.store,{type:'submitOrder',args:['store-a',{[context.product.id]:1},nextDelivery(),''],expectedQuotes:{[context.product.id]:{unit:'箱',price:100,taxBasis:'unspecified',taxRate:null,perBase:1}},idempotencyKey:crypto.randomUUID()},{onCommitted:value=>{committed=value;}});
  await db.prepare("UPDATE notification_events SET title='INTERNAL TITLE',body='采购价 999 INTERNAL' WHERE tenant_id=?").bind(context.admin.tenantId).run();
  const sent=[],sender=async(sub,payload)=>{sent.push({sub,payload:JSON.parse(payload)});return {statusCode:201};};
  assert.deepEqual(await dispatchCommittedPushes({...vapid,DB:db},committed,{send:sender}),{attempted:2,delivered:2});
  assert.equal(sent.find(row=>row.payload.portal==='admin').payload.title,'New order from 安全门店');
  const storePayload=sent.find(row=>row.payload.portal==='store').payload;
  assert.equal(storePayload.title,'注文を受け付けました');assert.match(storePayload.body,/配送日/);assert.doesNotMatch(JSON.stringify(storePayload),/INTERNAL|999|采购价/);
  assert.deepEqual(await dispatchCommittedPushes({...vapid,DB:db},committed,{send:sender}),{attempted:2,delivered:0});
  assert.equal(sent.length,2);
});

test('dispatch paginates beyond one hundred devices and notification disable blocks the affected portal',async()=>{
  const context=await setup('push-pages'),adminSession=await session(context.admin,'4'),storeSession=await session(context.store,'5');
  for(let index=0;index<101;index++)await subscribePush({...vapid,DB:db},context.admin,subscription('page-'+index),{writeGuard:adminSession.guard});
  await subscribePush({...vapid,DB:db},context.store,subscription('disabled-store'),{writeGuard:storeSession.guard});
  await db.prepare(`INSERT INTO tenant_portal_features(tenant_id,admin_multilingual_enabled,admin_notifications_enabled,store_flow_enabled,store_multilingual_enabled,store_notifications_enabled,updated_at)
    VALUES(?,1,1,0,1,0,?)`).bind(context.admin.tenantId,new Date().toISOString()).run();
  await db.batch([disablePushSubscriptionsStatement(db,context.admin.tenantId,'store')]);
  assert.equal((await db.prepare("SELECT count(*) AS n FROM push_subscriptions WHERE tenant_id=? AND portal='store'").bind(context.admin.tenantId).first()).n,0);
  let committed;await executeCommand(db,context.store,{type:'submitOrder',args:['store-a',{[context.product.id]:1},nextDelivery(),''],expectedQuotes:{[context.product.id]:{unit:'箱',price:100,taxBasis:'unspecified',taxRate:null,perBase:1}},idempotencyKey:crypto.randomUUID()},{onCommitted:value=>{committed=value;}});
  const pending=[],queue={send:async body=>pending.push(body),sendBatch:async rows=>pending.push(...rows.map(row=>row.body))},env={...vapid,DB:db,PUSH_QUEUE:queue};
  assert.deepEqual(await enqueueCommittedPushes(env,committed),{queued:1});
  let sends=0,invocations=0;
  while(pending.length){
    let perInvocation=0;const body=pending.shift();invocations++;
    await handlePushQueue({messages:[{body,ack(){},retry(){assert.fail('queue item should not retry');}}]},env,{send:async()=>{sends++;perInvocation++;return {statusCode:201};}});
    assert.ok(perInvocation<=1,'fan-out and delivery are split so one Queue invocation performs at most one external request');
  }
  assert.equal(sends,101);assert.equal(invocations,107);
});

test('transient delivery retries once and a gone endpoint is removed',async()=>{
  const context=await setup('push-gone'),adminSession=await session(context.admin,'6');
  await subscribePush({...vapid,DB:db},context.admin,subscription('gone'),{writeGuard:adminSession.guard});
  let committed;await executeCommand(db,context.admin,{type:'setWarehouseStock',args:[context.product.id,5],idempotencyKey:crypto.randomUUID()},{onCommitted:value=>{committed=value;}});
  let calls=0;await dispatchCommittedPushes({...vapid,DB:db},committed,{send:async()=>{calls++;throw Object.assign(new Error('gone'),{statusCode:calls===1?503:410});}});
  assert.equal(calls,2);assert.equal((await db.prepare('SELECT count(*) AS n FROM push_subscriptions WHERE user_id=?').bind(context.admin.userId).first()).n,0);
});

test('Queue transient failure is retried by Queue and reclaims the failed delivery lease',async()=>{
  const context=await setup('push-queue-retry'),adminSession=await session(context.admin,'9');
  await subscribePush({...vapid,DB:db},context.admin,subscription('queue-retry'),{writeGuard:adminSession.guard});
  let committed;await executeCommand(db,context.admin,{type:'setWarehouseStock',args:[context.product.id,5],idempotencyKey:crypto.randomUUID()},{onCommitted:value=>{committed=value;}});
  const pending=[],queue={send:async body=>pending.push(body),sendBatch:async rows=>pending.push(...rows.map(row=>row.body))},env={...vapid,DB:db,PUSH_QUEUE:queue};
  await enqueueCommittedPushes(env,committed);const fanout=pending.shift();let calls=0,retried=false,acked=false;
  await handlePushQueue({messages:[{body:fanout,ack(){},retry(){assert.fail('fan-out should succeed');}}]},env,{send:async()=>{assert.fail('fan-out must not make an external request');}});
  const body=pending.shift();
  await handlePushQueue({messages:[{body,ack(){acked=true;},retry(){retried=true;}}]},env,{send:async()=>{calls++;throw Object.assign(new Error('temporary'),{statusCode:503});}});
  assert.equal(retried,true);assert.equal(acked,false);assert.equal(calls,1);
  await handlePushQueue({messages:[{body,ack(){acked=true;},retry(){assert.fail('second attempt should succeed');}}]},env,{send:async()=>{calls++;return {statusCode:201};}});
  assert.equal(acked,true);assert.equal(calls,2);
  const delivery=await db.prepare("SELECT status,attempts FROM push_deliveries WHERE event_scope='tenant'").all();
  assert.ok(delivery.results.some(row=>row.status==='delivered'&&row.attempts===2));
});

test('platform Queue fan-out handles out-of-order events, localizes payloads and advances only after durable fan-out',async()=>{
  const platform={tenantId:null,storeId:null,userId:'platform-push-queue',role:'platform',accountRole:'owner',version:0,displayName:'平台负责人'};
  await db.prepare(`INSERT INTO staff_accounts(id,login_id,tenant_id,store_id,role,account_role,name,contact,status,version,created_at)
    VALUES(?, ?, NULL, NULL, 'platform','owner',?,'','active',0,?)`).bind(platform.userId,'platform:'+platform.userId,platform.displayName,Math.floor(Date.now()/1000)).run();
  const platformSession=await session(platform,'a');
  await subscribePush({...vapid,DB:db},platform,subscription('platform-queue','en-US'),{writeGuard:platformSession.guard});
  for(const action of ['开通中央厨房','更新客户配置'])await db.prepare(`INSERT INTO account_audit(id,tenant_id,store_id,actor_id,actor_name,action,target_id,created_at)
    VALUES(?,?,NULL,?,?,?,?,?)`).bind(crypto.randomUUID(),'push-config',platform.userId,platform.displayName,action,'push-config',Math.floor(Date.now()/1000)).run();
  const pending=[],queue={send:async body=>pending.push(body),sendBatch:async rows=>pending.push(...rows.map(row=>row.body))},env={...vapid,DB:db,PUSH_QUEUE:queue};
  await enqueuePlatformPushes(env);const scan=pending.shift();
  await handlePushQueue({messages:[{body:scan,ack(){},retry(){assert.fail('scan should succeed');}}]},env,{send:async()=>assert.fail('scan must not send externally')});
  const events=pending.splice(0).reverse();assert.equal(events.length,2);
  for(const body of events)await handlePushQueue({messages:[{body,ack(){},retry(){assert.fail('fan-out should succeed');}}]},env,{send:async()=>assert.fail('fan-out must not send externally')});
  const deliveries=pending.splice(0),payloads=[];assert.equal(deliveries.length,2);
  for(const body of deliveries)await handlePushQueue({messages:[{body,ack(){},retry(){assert.fail('delivery should succeed');}}]},env,{send:async(_subscription,payload)=>{payloads.push(JSON.parse(payload));return {statusCode:201};}});
  assert.deepEqual(new Set(payloads.map(row=>row.title)),new Set(['Customer activated','Customer settings updated']));
  assert.ok(payloads.every(row=>row.url.includes('login=platform')&&row.url.includes('tenant=push-config')));
  const saved=await db.prepare("SELECT platform_start_cursor,platform_cursor FROM push_subscriptions WHERE user_id=?").bind(platform.userId).first();
  assert.ok(saved.platform_cursor>saved.platform_start_cursor);
});

test('scheduled recovery re-enqueues committed notification outbox gaps without business rewrites',async()=>{
  const context=await setup('push-recovery'),adminSession=await session(context.admin,'b');
  await subscribePush({...vapid,DB:db},context.admin,subscription('recovery'),{writeGuard:adminSession.guard});
  await executeCommand(db,context.admin,{type:'setWarehouseStock',args:[context.product.id,5],idempotencyKey:crypto.randomUUID()});
  const pending=[],queue={send:async body=>pending.push(body),sendBatch:async rows=>pending.push(...rows.map(row=>row.body))};
  const result=await enqueuePushRecovery({...vapid,DB:db,PUSH_QUEUE:queue});
  assert.ok(result.queued>=1);assert.ok(pending.some(row=>row.type==='tenant-event'&&row.tenantId===context.admin.tenantId));
});

test('account logout removes only the current session subscriptions',async()=>{
  const context=await setup('push-logout'),raw='f'.repeat(64),rawHash=await hashToken(raw),second=await session(context.admin,'8');
  await db.prepare('INSERT INTO account_sessions(hash,account_id,expires,version) VALUES(?,?,?,0)').bind(rawHash,context.admin.userId,Math.floor(Date.now()/1000)+3600).run();
  const first={hash:rawHash,guard:{sql:'EXISTS(SELECT 1 FROM account_sessions WHERE hash=? AND account_id=?)',params:[rawHash,context.admin.userId]}};
  await subscribePush({...vapid,DB:db},context.admin,subscription('logout-first'),{writeGuard:first.guard});
  await subscribePush({...vapid,DB:db},context.admin,subscription('logout-second'),{writeGuard:second.guard});
  const response=await handleAccounts(new Request('http://localhost/api/accounts/logout',{method:'POST',headers:{Origin:'http://localhost','Content-Type':'application/json',Cookie:`kuraflow_local_account=${raw}`},body:'{}'}),{DB:db,LOCAL_TEST:'1',PUBLIC_ORIGIN:origin});
  assert.equal(response.status,200);
  const rows=await db.prepare('SELECT session_hash FROM push_subscriptions WHERE user_id=?').bind(context.admin.userId).all();
  assert.deepEqual(rows.results.map(row=>row.session_hash),[second.hash]);
});

test('payload helpers keep deep links same-origin and normalize supported locales',()=>{
  assert.equal(pushInternals.subscriptionBody(subscription('locale','vi-VN')).locale,'vi');
  assert.match(pushInternals.adminPayload({kind:'order_updated',title:'x',body:'x',target_id:'A/B',delivery_date:'2026-11-29'},1,'en').url,/^\/?/);
});
