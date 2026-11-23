import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import worker from '../../backend/worker.js';
import {seedTenant,loadState} from '../../backend/repository.js';
import {hashToken} from '../../backend/auth.js';
import {createStaff,ensureMaster} from '../../backend/accounts.js';
import nodeCrypto from 'node:crypto';
import {syncBuiltinESMExports} from 'node:module';
import {businessClientHeaders} from '../../src/shared/business-client.js';

let runtime,db;
const origin='https://command-races.example.test';
before(async()=>{
  runtime=new Miniflare(convertV4MiniflareOptions({workers:[{name:'command-races',modules:true,script:'export default {fetch(){return new Response("ok")}}',compatibilityDate:'2026-10-08',d1Databases:{DB:'command-races'}}]}));
  db=await runtime.getD1Database('DB');
  for(const file of (await readdir(new URL('../../backend/migrations/',import.meta.url))).filter(file=>file.endsWith('.sql')).sort())await db.exec((await readFile(new URL('../../backend/migrations/'+file,import.meta.url),'utf8')).replace(/--[^\n]*/g,'').replace(/\s+/g,' '));
});
after(async()=>runtime?.dispose());
async function fixture(){
  const tenantId=crypto.randomUUID(),accountId=crypto.randomUUID(),token=crypto.randomUUID().replaceAll('-','').repeat(2),hash=await hashToken(token);
  await seedTenant(db,{tenantId,state:{version:2,products:[{id:'p1',name:'商品',unit:'KG',stock:10}],stores:[{id:'s1',name:'门店'}],prices:{s1:{p1:100}},quoteMeta:{s1:{p1:{taxBasis:'exclusive',taxRate:.08}}},orders:[],documents:[],inventory:{p1:10},storeAllocations:{},settings:{companyName:'隔离测试厨房'}}});
  await db.batch([
    db.prepare('INSERT INTO organizations(tenant_id,code,created_at) VALUES(?,?,1)').bind(tenantId,'ORG-'+tenantId),
    db.prepare("INSERT INTO staff_accounts(id,login_id,tenant_id,role,account_role,name,contact,status,created_at) VALUES(?,?,?,'admin','member','操作员','','active',1)").bind(accountId,accountId,tenantId),
    db.prepare('INSERT INTO account_sessions(hash,account_id,expires,version) VALUES(?,?,?,0)').bind(hash,accountId,Math.floor(Date.now()/1000)+3600),
  ]);
  return {tenantId,accountId,token,hash};
}
function beforeBusinessCommit(effect,matches=sql=>sql.startsWith('UPDATE tenants SET core_json =')){
  const original=new WeakMap(),sqlFor=new WeakMap();let fired=false,proxy;
  const statement=(value,sql)=>{const wrapped=new Proxy(value,{get(target,key){if(key==='bind')return(...args)=>statement(target.bind(...args),sql);const property=target[key];return typeof property==='function'?property.bind(target):property;}});original.set(wrapped,value);sqlFor.set(wrapped,sql);return wrapped;};
  proxy=new Proxy(db,{get(target,key){
    if(key==='prepare')return sql=>statement(target.prepare(sql),sql);
    if(key==='withSession')return()=>proxy;
    if(key==='batch')return async entries=>{if(!fired&&entries.some(entry=>matches(sqlFor.get(entry)||''))){fired=true;await effect();}return target.batch(entries.map(entry=>original.get(entry)||entry));};
    const value=target[key];return typeof value==='function'?value.bind(target):value;
  }});
  return {proxy,fired:()=>fired};
}
test('normal business commands cannot commit after logout, disable, credential version change, or organization suspension',async()=>{
  for(const race of ['logout','disable','version','organization']){
    const f=await fixture(),before=await loadState(db,f.tenantId);
    const {proxy,fired}=beforeBusinessCommit(async()=>{
      if(race==='logout')await db.prepare('DELETE FROM account_sessions WHERE hash=?').bind(f.hash).run();
      if(race==='disable')await db.prepare("UPDATE staff_accounts SET status='disabled',version=version+1 WHERE id=?").bind(f.accountId).run();
      if(race==='version')await db.prepare('UPDATE staff_accounts SET version=version+1 WHERE id=?').bind(f.accountId).run();
      if(race==='organization')await db.prepare('UPDATE organizations SET active=0 WHERE tenant_id=?').bind(f.tenantId).run();
    });
    const command={type:'addManualTask',args:[{title:'不得在撤销后保存',note:'',dueDate:'2026-12-01'}],idempotencyKey:crypto.randomUUID()};
    const request=new Request(origin+'/api/commands',{method:'POST',headers:businessClientHeaders({Origin:origin,'Content-Type':'application/json',Cookie:'__Host-kuraflow_account='+f.token}),body:JSON.stringify(command)});
    const response=await worker.fetch(request,{DB:proxy,PUBLIC_ORIGIN:origin,LOCAL_TEST:'0'},{}),body=await response.json();
    assert.equal(fired(),true,race+': '+JSON.stringify(body));assert.equal(response.status,409,race+': '+JSON.stringify(body));assert.deepEqual(await loadState(db,f.tenantId),before,race);
    assert.equal((await db.prepare('SELECT count(*) AS n FROM command_idempotency WHERE tenant_id=?').bind(f.tenantId).first()).n,0);
  }
});
test('a legacy empty expiry remains equivalent to no expiry for guarded commands',async()=>{
  const f=await fixture();await db.prepare("UPDATE organizations SET expires_on='' WHERE tenant_id=?").bind(f.tenantId).run();
  const command={type:'addManualTask',args:[{title:'无期限客户的正常待办',note:'',dueDate:'2026-12-01'}],idempotencyKey:crypto.randomUUID()};
  const response=await worker.fetch(new Request(origin+'/api/commands',{method:'POST',headers:businessClientHeaders({Origin:origin,'Content-Type':'application/json',Cookie:'__Host-kuraflow_account='+f.token}),body:JSON.stringify(command)}),{DB:db,PUBLIC_ORIGIN:origin,LOCAL_TEST:'0'},{});
  assert.equal(response.status,200,JSON.stringify(await response.json()));assert.equal((await loadState(db,f.tenantId)).state.manualTasks.length,1);
});

const testPassword='Session race test password 2026!';
const requestFor=(route,body,token)=>new Request(origin+route,{method:'POST',headers:businessClientHeaders({Origin:origin,'Content-Type':'application/json',Cookie:'__Host-kuraflow_account='+token}),body:JSON.stringify(body)});
const testEnv=DB=>({DB,PUBLIC_ORIGIN:origin,LOCAL_TEST:'0',STORE_CODE_KEY:'7'.repeat(64)});
async function ownerFixture(){const f=await fixture();await db.prepare("UPDATE staff_accounts SET account_role='owner' WHERE id=?").bind(f.accountId).run();f.actor={userId:f.accountId,role:'admin',accountRole:'owner',tenantId:f.tenantId,storeId:null,version:0,displayName:'负责人'};return f;}
async function memberFor(f){return (await createStaff(db,f.actor,{requestId:crypto.randomUUID(),username:'member-'+crypto.randomUUID().slice(0,8),name:'成员',password:testPassword})).account;}
async function whilePasswordRuns(effect,run){
  const original=nodeCrypto.scrypt;let pending,fired=false;
  nodeCrypto.scrypt=(...args)=>{const callback=args.pop();if(!fired){fired=true;pending=effect();}return original(...args,(error,key)=>{Promise.resolve(pending).then(()=>callback(error,key),callback);});};
  syncBuiltinESMExports();
  try{const result=await run();assert.equal(fired,true,'The request must actually enter scrypt');return result;}finally{nodeCrypto.scrypt=original;syncBuiltinESMExports();}
}
test('logout during password hashing cannot create an administrator or change a member profile',async()=>{
  const owner=await ownerFixture(),username='blocked-'+crypto.randomUUID().slice(0,8);
  const created=await whilePasswordRuns(()=>db.prepare('DELETE FROM account_sessions WHERE hash=?').bind(owner.hash).run(),()=>worker.fetch(requestFor('/api/team/create',{username,name:'不得保存',password:testPassword,requestId:crypto.randomUUID()},owner.token),testEnv(db),{}));
  assert.equal(created.status,409,JSON.stringify(await created.json()));assert.equal(await db.prepare('SELECT id FROM staff_accounts WHERE login_id=?').bind(username).first(),null);
  const f=await ownerFixture(),member=await memberFor(f),token=crypto.randomUUID().replaceAll('-','').repeat(2),hash=await hashToken(token);
  await db.prepare('INSERT INTO account_sessions(hash,account_id,expires,version) VALUES(?,?,?,0)').bind(hash,member.id,Math.floor(Date.now()/1000)+3600).run();const before=await db.prepare('SELECT * FROM staff_accounts WHERE id=?').bind(member.id).first();
  const changed=await whilePasswordRuns(()=>db.prepare('DELETE FROM account_sessions WHERE hash=?').bind(hash).run(),()=>worker.fetch(requestFor('/api/accounts/profile',{username:member.username+'-new',oldPassword:testPassword,password:testPassword+' changed'},token),testEnv(db),{}));
  assert.equal(changed.status,409,JSON.stringify(await changed.json()));assert.deepEqual(await db.prepare('SELECT * FROM staff_accounts WHERE id=?').bind(member.id).first(),before);
});

test('administrator creation replay rechecks logout and target edits after verifying the saved password',async()=>{
  for(const race of ['logout','target-edit']){
    const f=await ownerFixture(),member=await memberFor(f),body={requestId:member.id,username:member.username,name:'成员',password:testPassword};
    const effect=race==='logout'?()=>db.prepare('DELETE FROM account_sessions WHERE hash=?').bind(f.hash).run():()=>db.prepare("UPDATE staff_accounts SET name='并发修改姓名',version=version+1 WHERE id=?").bind(member.id).run();
    const result=await whilePasswordRuns(effect,()=>worker.fetch(requestFor('/api/team/create',body,f.token),testEnv(db),{}));
    assert.equal(result.status,409,JSON.stringify(await result.json()));
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM account_audit WHERE action='添加管理员' AND target_id=?").bind(member.id).first()).n,1);
  }
});
test('logout racing administrator edit/delete or store master-code rotation aborts all target changes',async()=>{
  for(const action of ['edit','delete','rotate']){
    const f=await ownerFixture();let target,route,body,pattern;
    if(action==='rotate'){target=(await ensureMaster(db,testEnv(db),f.tenantId,'s1')).account;route='/api/team/master-key';body={storeId:'s1',rotate:true};pattern=sql=>sql.startsWith("UPDATE staff_accounts SET version=version+1,status='active'");}
    else{target=await memberFor(f);route=action==='edit'?'/api/team/update':'/api/team/delete';body=action==='edit'?{accountId:target.id,version:0,action:'edit',username:target.username,name:'不得保存',contact:'',password:testPassword+' updated'}:{accountId:target.id,version:0};pattern=sql=>sql.startsWith('UPDATE staff_accounts SET');}
    const before=await db.prepare('SELECT * FROM staff_accounts WHERE id=?').bind(target.id).first(),keyBefore=await db.prepare('SELECT * FROM account_keys WHERE account_id=?').bind(target.id).first();
    const {proxy,fired}=beforeBusinessCommit(()=>db.prepare('DELETE FROM account_sessions WHERE hash=?').bind(f.hash).run(),pattern);
    const response=await worker.fetch(requestFor(route,body,f.token),testEnv(proxy),{});assert.equal(fired(),true);assert.equal(response.status,409,action+': '+JSON.stringify(await response.json()));assert.deepEqual(await db.prepare('SELECT * FROM staff_accounts WHERE id=?').bind(target.id).first(),before);assert.deepEqual(await db.prepare('SELECT * FROM account_keys WHERE account_id=?').bind(target.id).first(),keyBefore);assert.equal(await db.prepare('SELECT * FROM staff_account_archives WHERE account_id=?').bind(target.id).first(),null);
  }
});
async function platformSession(){
  let row=await db.prepare("SELECT * FROM staff_accounts WHERE role='platform' AND account_role='owner'").first();
  if(!row){const id=crypto.randomUUID();await db.prepare("INSERT INTO staff_accounts(id,login_id,role,account_role,name,contact,status,created_at) VALUES(?,?,'platform','owner','平台负责人','','active',1)").bind(id,id).run();row=await db.prepare('SELECT * FROM staff_accounts WHERE id=?').bind(id).first();}
  const token=crypto.randomUUID().replaceAll('-','').repeat(2),hash=await hashToken(token);await db.prepare('INSERT INTO account_sessions(hash,account_id,expires,version) VALUES(?,?,?,?)').bind(hash,row.id,Math.floor(Date.now()/1000)+3600,row.version).run();return {token,hash};
}
test('platform configuration, provisioning and password reset retain their session at the commit boundary',async()=>{
  for(const action of ['configure','provision','password']){
    const f=await ownerFixture(),platform=await platformSession(),member=await memberFor(f),newTenant=crypto.randomUUID();
    const route=action==='configure'?'/api/platform/update':action==='provision'?'/api/platform/create':'/api/platform/staff/password';
    const body=action==='configure'?{tenantId:f.tenantId,settingsVersion:0,plan:'不得保存',active:false}:action==='provision'?{requestId:newTenant,name:'不得开通',ownerName:'负责人',contact:''}:{tenantId:f.tenantId,storeId:null,accountId:member.id,version:0,password:testPassword+' reset'};
    const {proxy,fired}=beforeBusinessCommit(()=>db.prepare('DELETE FROM account_sessions WHERE hash=?').bind(platform.hash).run(),sql=>sql.startsWith('UPDATE organizations SET')||sql.startsWith('INSERT INTO tenants(')||sql.startsWith('UPDATE staff_accounts SET password_hash='));
    const before=await db.prepare('SELECT * FROM organizations WHERE tenant_id=?').bind(f.tenantId).first(),account=await db.prepare('SELECT * FROM staff_accounts WHERE id=?').bind(member.id).first();
    const response=await worker.fetch(requestFor(route,body,platform.token),testEnv(proxy),{});assert.equal(fired(),true);assert.equal(response.status,409,action+': '+JSON.stringify(await response.json()));assert.deepEqual(await db.prepare('SELECT * FROM organizations WHERE tenant_id=?').bind(f.tenantId).first(),before);assert.deepEqual(await db.prepare('SELECT * FROM staff_accounts WHERE id=?').bind(member.id).first(),account);assert.equal(await db.prepare('SELECT id FROM tenants WHERE id=?').bind(newTenant).first(),null);
  }
});
