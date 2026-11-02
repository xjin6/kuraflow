import test from 'node:test';import assert from 'node:assert/strict';import {DatabaseSync} from 'node:sqlite';import {readFileSync,readdirSync} from 'node:fs';
import {handlePlatformFlow,getFlowPolicy} from '../../backend/flow-control.js';import {createFlowStore} from '../../backend/flow-store.js';import {createFlowProvider} from '../../backend/flow-provider.js';import {hashToken} from '../../backend/auth.js';import {getIdentity} from '../../backend/accounts.js';
const origin='https://platform-flow-session.example.test';
class D1 {
  constructor(){this.sql=new DatabaseSync(':memory:');const dir=new URL('../../backend/migrations/',import.meta.url);for(const f of readdirSync(dir).filter(f=>f.endsWith('.sql')).sort())this.sql.exec(readFileSync(new URL(f,dir),'utf8'));this.beforeBatch=null;}
  prepare(sql){const make=(args=[])=>({sql,bind:(...v)=>make(v),first:async()=>this.sql.prepare(sql).get(...args)||null,all:async()=>({results:this.sql.prepare(sql).all(...args)}),run:async()=>({meta:this.sql.prepare(sql).run(...args)}),sync:()=>({meta:this.sql.prepare(sql).run(...args)})});return make();}
  async batch(statements){await this.beforeBatch?.(statements);this.sql.exec('BEGIN');try{const result=statements.map(s=>s.sync());this.sql.exec('COMMIT');return result;}catch(e){this.sql.exec('ROLLBACK');throw e;}}
}
async function fixture(t,{scope='tenant',connected=true}={}){
  const db=new D1();t.after(()=>db.sql.close());const actorId=crypto.randomUUID(),tenantId='tenant-'+crypto.randomUUID(),token=crypto.randomUUID().replaceAll('-','').repeat(2),hash=await hashToken(token);
  db.sql.prepare("INSERT INTO tenants(id,name,core_json) VALUES(?,'测试厨房','{\"stores\":[]}')").run(tenantId);
  db.sql.prepare("INSERT INTO staff_accounts(id,login_id,role,account_role,name,contact,status,created_at) VALUES(?,?,'platform','owner','平台负责人','','active',1)").run(actorId,actorId);
  db.sql.prepare('INSERT INTO account_sessions(hash,account_id,expires,version) VALUES(?,?,?,0)').run(hash,actorId,Math.floor(Date.now()/1000)+3600);
  const env={DB:db,PUBLIC_ORIGIN:origin,LOCAL_TEST:'0',STORE_CODE_KEY:'a'.repeat(64)},request=(route='',body)=>new Request(origin+'/api/platform/flow'+route,{method:body===undefined?'GET':'POST',headers:{Origin:origin,'Content-Type':'application/json',Cookie:'__Host-kuraflow_account='+token},...(body===undefined?{}:{body:JSON.stringify(body)})});
  const actor=await getIdentity(request(),env),target=scope==='platform'?actor:{role:'admin',accountRole:'owner',tenantId,userId:actorId},key=scope==='platform'?'@platform':tenantId,store=createFlowStore(env);
  if(connected)await store.saveConnection(target,{githubToken:'gho_'+ 'OLD_TOKEN_FOR_TEST_'.repeat(2),model:'model-a'});
  let validationEffect=null;
  const provider=createFlowProvider({store,fetchImpl:async url=>{
    if(url==='https://api.github.com/user')return Response.json({login:'test-user'});
    if(url==='https://api.github.com/copilot_internal/v2/token')return Response.json({token:'synthetic-copilot-token'});
    if(url==='https://api.githubcopilot.com/models'){await validationEffect?.();return Response.json({data:[{id:'model-a',name:'Model A'},{id:'model-b',name:'Model B'}]});}
    throw Error('Unexpected test upstream');
  }});
  const revoke=async kind=>{if(kind==='logout')db.sql.prepare('DELETE FROM account_sessions WHERE hash=?').run(hash);else if(kind==='disable')db.sql.prepare("UPDATE staff_accounts SET status='disabled',version=version+1 WHERE id=?").run(actorId);else db.sql.prepare('UPDATE staff_accounts SET version=version+1 WHERE id=?').run(actorId);};
  const snapshot=()=>Object.fromEntries(['flow_connections','flow_model_catalogues','platform_features','tenant_features','tenant_ui_features','tenant_portal_features','tenant_dispatch_features','account_audit'].map(table=>[table,db.sql.prepare('SELECT * FROM '+table+' ORDER BY rowid').all()]));
  return {db,env,key,target,store,provider,request,revoke,snapshot,setValidationEffect:effect=>validationEffect=effect,handle:(route,body)=>handlePlatformFlow(request(route,body),env,{}, {store,provider})};
}
const newToken='gho_'+ 'NEW_TOKEN_FOR_TEST_'.repeat(2);
test('real prebuilt provider cannot create or replace credentials after logout, disable or version change during validation',async t=>{
  for(const scope of ['tenant','platform'])for(const connected of [false,true])for(const race of ['logout','disable','version']){
    const h=await fixture(t,{scope,connected}),before=h.snapshot();h.setValidationEffect(()=>h.revoke(race));
    const response=await h.handle('/connection',{tenantId:h.key,token:newToken});assert.equal(response.status,401,scope+'/'+race+': '+await response.text());assert.deepEqual(h.snapshot(),before,scope+'/'+race);
  }
});
test('feature and model changes cannot save a partial matrix after session revocation during provider validation',async t=>{
  for(const scope of ['tenant','platform'])for(const race of ['logout','disable','version']){
    const h=await fixture(t,{scope}),before=h.snapshot(),policy=await getFlowPolicy(h.env,h.key);h.setValidationEffect(()=>h.revoke(race));
    const portals={admin:{flowEnabled:true,multilingualEnabled:true,notificationsEnabled:false,dispatchEnabled:true},store:{flowEnabled:true,multilingualEnabled:false,notificationsEnabled:true}};
    const response=await h.handle('',{tenantId:h.key,version:policy.version,enabled:true,model:'model-b',...(scope==='tenant'?{portals}:{})});assert.equal(response.status,401,scope+'/'+race+': '+await response.text());
    const after=h.snapshot();delete before.flow_model_catalogues;delete after.flow_model_catalogues;assert.deepEqual(after,before);
  }
});
test('actual connection and feature SQL transactions recheck auth after asynchronous validation returns',async t=>{
  for(const scope of ['tenant','platform'])for(const kind of ['connection','features']){
    const h=await fixture(t,{scope}),before=h.snapshot(),policy=await getFlowPolicy(h.env,h.key);let fired=false;
    h.db.beforeBatch=async statements=>{if(!fired&&statements.some(s=>kind==='connection'?/^(INSERT INTO|UPDATE) flow_connections/.test(s.sql):/^(INSERT INTO tenant_features|UPDATE (platform_features|tenant_features))/.test(s.sql))){fired=true;await h.revoke('logout');}};
    const response=kind==='connection'?await h.handle('/connection',{tenantId:h.key,token:newToken}):await h.handle('',{tenantId:h.key,version:policy.version,enabled:true,model:'model-b'});
    assert.equal(fired,true);assert.equal(response.status,409,scope+'/'+kind+': '+await response.text());const after=h.snapshot();delete before.flow_model_catalogues;delete after.flow_model_catalogues;assert.deepEqual(after,before);
  }
});
test('connection audit failure rolls back encrypted credentials, and successful tenant/platform saves keep namespace isolation',async t=>{
  for(const scope of ['tenant','platform']){
    const h=await fixture(t,{scope}),before=h.snapshot();h.db.sql.exec("CREATE TRIGGER deny_connection_audit BEFORE INSERT ON account_audit WHEN NEW.action='flow.connection.update' BEGIN SELECT RAISE(ABORT,'synthetic audit failure'); END;");
    const rejected=await h.handle('/connection',{tenantId:h.key,token:newToken});assert.equal(rejected.status,500);assert.deepEqual(h.snapshot(),before);h.db.sql.exec('DROP TRIGGER deny_connection_audit');
    const saved=await h.handle('/connection',{tenantId:h.key,token:newToken});assert.equal(saved.status,200,await saved.text());assert.equal((await h.store.getConnection(h.target)).data.githubToken,newToken);assert.equal(h.db.sql.prepare('SELECT COUNT(*) AS n FROM account_audit').get().n,1);assert.equal(h.db.sql.prepare('SELECT COUNT(*) AS n FROM tenants').get().n,1);
    const raw=h.db.sql.prepare('SELECT tenant_id,data_cipher FROM flow_connections').get();assert.equal(raw.tenant_id,h.key);assert.ok(!raw.data_cipher.includes(newToken));
  }
});
