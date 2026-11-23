import assert from 'node:assert/strict';
import {test,before,after} from 'node:test';
import {readFile,readdir} from 'node:fs/promises';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import worker from '../../backend/worker.js';
import {seedTenant,loadState} from '../../backend/repository.js';
import {hashToken} from '../../backend/auth.js';
import {BUSINESS_CLIENT_HEADER,BUSINESS_CLIENT_CAPABILITY,businessClientHeaders} from '../../src/shared/business-client.js';

const origin='https://client-compatibility.example.test';
let runtime,db;
before(async()=>{
  runtime=new Miniflare(convertV4MiniflareOptions({workers:[{name:'client-compatibility-test',modules:true,script:'export default {fetch(){return new Response("ok")}}',compatibilityDate:'2026-10-08',d1Databases:{DB:'client-compatibility-test'}}]}));
  db=await runtime.getD1Database('DB');
  for(const name of (await readdir(new URL('../../backend/migrations/',import.meta.url))).filter(name=>name.endsWith('.sql')).sort())await db.exec((await readFile(new URL('../../backend/migrations/'+name,import.meta.url),'utf8')).replace(/--[^\n]*/g,'').replace(/\s+/g,' '));
});
after(async()=>runtime?.dispose());

async function fixture(){
  const tenantId=crypto.randomUUID();
  await seedTenant(db,{tenantId,state:{version:2,products:[{id:'p1',name:'合成商品',unit:'KG',stock:10}],stores:[{id:'s1',name:'合成门店'}],prices:{s1:{p1:10}},quoteMeta:{s1:{p1:{taxBasis:'exclusive',taxRate:0}}},orders:[{id:'saved-v2',storeId:'s1',storeName:'合成门店',date:'2026-11-23',deliveryDate:'2026-11-23',submittedAt:'2026-11-22T00:00:00Z',stage:'delivered',documentRoundingPolicy:'jpy-document-half-up-v2',documentRecipient:{name:'合成门店',address:'合成地址'},items:[{productId:'p1',productName:'合成商品',unit:'KG',qty:1,baseQty:1,perBase:1,price:10,taxBasis:'exclusive',taxRate:0}]}],documents:[],inventory:{p1:10},storeAllocations:{},settings:{companyName:'合成厨房'}}});
  await db.batch([
    db.prepare('INSERT INTO organizations(tenant_id,code,created_at) VALUES(?,?,1)').bind(tenantId,'ORG-'+tenantId),
    db.prepare("INSERT INTO tenant_features(tenant_id,flow_enabled,flow_model,version,updated_at) VALUES(?,1,'fixture-model',1,'now')").bind(tenantId),
    db.prepare("INSERT INTO tenant_dispatch_features(tenant_id,enabled,updated_at) VALUES(?,1,'now')").bind(tenantId),
  ]);
  const tokens={};
  for(const role of ['admin','store','platform']){
    const userId=crypto.randomUUID(),token=crypto.randomUUID().replaceAll('-','').repeat(2);tokens[role]=token;
    await db.batch([
      db.prepare("INSERT INTO staff_accounts(id,login_id,tenant_id,store_id,role,account_role,name,contact,status,created_at) VALUES(?,?,?,?,?,'member','合成账号','','active',1)").bind(userId,userId,role==='platform'?null:tenantId,role==='store'?'s1':null,role),
      db.prepare('INSERT INTO account_sessions(hash,account_id,expires,version) VALUES(?,?,?,0)').bind(await hashToken(token),userId,Math.floor(Date.now()/1000)+3600),
    ]);
  }
  const env={DB:db,PUBLIC_ORIGIN:origin,LOCAL_TEST:'0',STORE_CODE_KEY:'a'.repeat(64)};
  const call=async(path,{role='admin',body,capability,requestOrigin=origin}={})=>{
    const headers={Origin:requestOrigin,'Content-Type':'application/json',...(tokens[role]?{Cookie:'__Host-kuraflow_account='+tokens[role]}:{})};
    if(capability!==undefined)headers[BUSINESS_CLIENT_HEADER]=capability;
    const response=await worker.fetch(new Request(origin+path,{method:body===undefined?'GET':'POST',headers,...(body===undefined?{}:{body:JSON.stringify(body)})}),env,{});
    return {status:response.status,headers:response.headers,data:await response.json()};
  };
  const business=async()=>({snapshot:await loadState(db,tenantId),audit:(await db.prepare('SELECT COUNT(*) AS n FROM business_audit_log WHERE tenant_id=?').bind(tenantId).first()).n,commands:(await db.prepare('SELECT COUNT(*) AS n FROM command_idempotency WHERE tenant_id=?').bind(tenantId).first()).n});
  const command={type:'addManualTask',args:[{title:'合成待办',note:'',dueDate:'2099-01-01'}],idempotencyKey:crypto.randomUUID()};
  return {call,business,command,tenantId};
}

test('business client headers preserve input formats and replace stale capability case-insensitively',()=>{
  const object={'Content-Type':'image/png','x-kuraflow-business-client':'old','X-Request':'kept'},copy={...object};
  for(const input of [object,Object.entries(object),new Headers(object)]){
    const result=businessClientHeaders(input),headers=new Headers(result);
    assert.equal(Object.getPrototypeOf(result),Object.prototype);
    assert.equal(headers.get(BUSINESS_CLIENT_HEADER),BUSINESS_CLIENT_CAPABILITY);
    assert.equal(headers.get('Content-Type'),'image/png');assert.equal(headers.get('X-Request'),'kept');
    assert.equal(Object.keys(result).filter(key=>key.toLowerCase()===BUSINESS_CLIENT_HEADER.toLowerCase()).length,1);
  }
  assert.deepEqual(object,copy);
  assert.deepEqual(businessClientHeaders(),{[BUSINESS_CLIENT_HEADER]:BUSINESS_CLIENT_CAPABILITY});
});

test('missing or unsupported capability blocks business snapshots and writes without revoking the session',async()=>{
  const h=await fixture(),before=await h.business();
  for(const capability of [undefined,'money-v1-recipient-v1'])for(const role of ['admin','store']){
    for(const [path,body] of [['/api/state',undefined],['/api/order-history?revision='+before.snapshot.revision+'&cursor=0',undefined],['/api/commands',h.command]]){
      const response=await h.call(path,{role,body,capability});
      assert.equal(response.status,409);assert.equal(response.data.code,'CLIENT_UPDATE_REQUIRED');
      assert.match(response.data.error,/页面已更新/);assert.equal(response.headers.get('Set-Cookie'),null);
      assert.equal(response.data.state,undefined);assert.equal(response.data.orders,undefined);assert.equal(response.data.result,undefined);
      assert.doesNotMatch(JSON.stringify(response.data),/saved-v2|jpy-document-half-up-v2|合成门店/);
    }
  }
  assert.deepEqual(await h.business(),before);
  const session=await h.call('/api/accounts/session');assert.equal(session.status,200);assert.equal(session.data.authenticated,true);
  for(const role of ['admin','store']){
    const response=await h.call('/api/state',{role,capability:BUSINESS_CLIENT_CAPABILITY});
    assert.equal(response.status,200);assert.equal(response.data.state.orders[0].documentRoundingPolicy,'jpy-document-half-up-v2');
  }
  const saved=await h.call('/api/commands',{body:h.command,capability:BUSINESS_CLIENT_CAPABILITY});
  assert.equal(saved.status,200);assert.equal(saved.data.result.title,'合成待办');
  assert.equal((await h.business()).commands,before.commands+1);
});

test('authentication, portal role and mutation origin take precedence over compatibility checks',async()=>{
  const h=await fixture();
  for(const [path,body] of [['/api/state',undefined],['/api/order-history?revision=0&cursor=0',undefined],['/api/commands',h.command],['/api/flow/dispatch/confirm',{}]]){
    for(const capability of [undefined,BUSINESS_CLIENT_CAPABILITY])assert.equal((await h.call(path,{role:'anonymous',body,capability})).status,401);
    assert.equal((await h.call(path,{role:'platform',body})).status,403);
  }
  for(const path of ['/api/commands','/api/flow/dispatch/confirm'])assert.equal((await h.call(path,{body:path==='/api/commands'?h.command:{},requestOrigin:'https://foreign.example.test'})).status,403);
  assert.equal((await h.call('/api/flow/dispatch/confirm',{role:'store',body:{}})).status,403);
});

test('dispatch confirmation preserves the upgrade code and rejects before any business mutation',async()=>{
  const h=await fixture(),before=await h.business();
  for(const capability of [undefined,'unsupported']){
    const response=await h.call('/api/flow/dispatch/confirm',{body:{},capability});
    assert.equal(response.status,409);assert.equal(response.data.code,'CLIENT_UPDATE_REQUIRED');
    assert.equal(response.data.state,undefined);assert.equal(response.data.result,undefined);
    assert.equal(response.headers.get('Set-Cookie'),null);
  }
  assert.deepEqual(await h.business(),before);
  assert.equal((await h.call('/api/accounts/session')).data.authenticated,true);
});

test('platform, account, calendar, Flow conversation and attachment routes remain available without capability',async()=>{
  const h=await fixture();
  for(const path of ['/api/accounts/session','/api/ui-features','/api/team/list','/api/order-calendar?from=2026-11-01&to=2026-11-30','/api/flow/conversations'])assert.equal((await h.call(path)).status,200,path);
  assert.equal((await h.call('/api/platform/kitchens',{role:'platform'})).status,200);
  for(const prefix of ['/api/flow/attachments','/api/flow/dispatch/attachments']){
    const attachment={id:crypto.randomUUID(),name:'synthetic.txt',kind:'text',bytes:16,parts:[{label:'第1行',text:'合成附件资料'}]};
    assert.equal((await h.call(prefix,{body:attachment})).status,200);
    const saved=await h.call(prefix+'/'+attachment.id);assert.equal(saved.status,200);assert.equal(saved.data.attachment.name,attachment.name);
  }
});
