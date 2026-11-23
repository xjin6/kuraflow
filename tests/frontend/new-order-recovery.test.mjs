import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {build} from 'esbuild';
import {JSDOM,VirtualConsole} from 'jsdom';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {executeCommand,seedTenant,loadState,getState} from '../../backend/repository.js';
import {projectRoot} from '../../scripts/lib/project-paths.mjs';
import {setImmediate as tick} from 'node:timers/promises';

const bundleOptions={bundle:true,write:false,format:'iife',logLevel:'silent',plugins:[{name:'public-seed',setup(builder){builder.onResolve({filter:/business-data\.js$/},()=>({path:projectRoot+'/src/shared/cloud-seed.js'}));}}]};
const cloudBundle=(await build({...bundleOptions,entryPoints:['src/app/cloud-client.js'],globalName:'Cloud'})).outputFiles[0].text;
const appBundle=(await build({...bundleOptions,entryPoints:['src/app/app.js']})).outputFiles[0].text;
let runtime,db,serial=0;
before(async()=>{
 runtime=new Miniflare(convertV4MiniflareOptions({workers:[{name:'new-order-recovery',modules:true,script:'export default {fetch(){return new Response("ok")}}',compatibilityDate:'2026-10-08',d1Databases:{DB:'new-order-recovery'}}]}));
 db=await runtime.getD1Database('DB');
 for(const name of (await readdir(new URL('../../backend/migrations/',import.meta.url))).filter(name=>name.endsWith('.sql')).sort())await db.exec((await readFile(new URL('../../backend/migrations/'+name,import.meta.url),'utf8')).replace(/--[^\n]*/g,'').replace(/\s+/g,' '));
});
after(async()=>{await runtime?.dispose();});

async function fixture(t){
 const principal={role:'store',tenantId:'recovery-'+(++serial),userId:'synthetic-store-user',storeId:'s1',displayName:'合成门店负责人',accountRole:'owner'};
 const quote={unit:'箱',price:100,taxBasis:'exclusive',taxRate:.08,perBase:1};
 await seedTenant(db,{tenantId:principal.tenantId,state:{version:2,products:[{id:'p1',name:'合成商品',category:'冷冻品',unit:'箱',stock:20}],stores:[{id:'s1',name:'合成门店'}],orders:[],documents:[],inventory:{p1:20},prices:{s1:{p1:100}},quoteMeta:{s1:{p1:quote}},storeAllocations:{},settings:{companyName:'合成厨房'}}});
 const errors=[],vc=new VirtualConsole();vc.on('jsdomError',error=>errors.push(error));
 const dom=new JSDOM('<div id="app"></div><div id="overlay-root"></div><div id="toast-container"></div>',{url:'https://order-recovery.test/?view=client',runScripts:'outside-only',pretendToBeVisual:true,virtualConsole:vc});
 const w=dom.window,calls=[];let failure='lost',rejectStatus=0,rejectCode='TEST_REJECTION',stateReads=0;
 w.__KURAFLOW_SESSION__={principal,...await getState(db,principal)};
 w.fetch=async(path,options={})=>{
  if(path==='/api/state'){stateReads++;return Response.json({...await getState(db,principal),principal});}
  if(String(path).startsWith('/api/notifications'))return Response.json({items:[],unreadCount:0,hasMore:false});
  if(path==='/api/flow/status')return Response.json({enabled:false,managed:true,connected:false});
  assert.equal(path,'/api/commands');const command=JSON.parse(options.body);calls.push(command);
  if(rejectStatus){const status=rejectStatus;rejectStatus=0;return Response.json({error:'合成拒绝',code:rejectCode},{status});}
  const result=await executeCommand(db,principal,command);
  const mode=failure;failure='';
  if(mode==='lost')throw new TypeError('Synthetic response loss after commit');
  if(mode==='truncated')return {ok:true,status:200,json:async()=>{throw new SyntaxError('Truncated response');}};
  return Response.json(result);
 };
 w.eval(cloudBundle);
 const create=async()=>w.Cloud.createCloudModel({principal,...await getState(db,principal)});
 const model=await create();Object.assign(model.state,{cart:{p1:2},cartUnits:{p1:'箱'},cartNote:'原备注',cartDeliveryDate:'2099-12-01'});model.save();
 const submit=model=>model.submitOrder('s1',model.state.cart,model.state.cartDeliveryDate,model.state.cartNote);
 t.after(()=>{w.close();assert.deepEqual(errors,[]);});
 return {w,principal,model,calls,create,submit,stateReads:()=>stateReads,setFailure:value=>failure=value,setRejection:(value,code='TEST_REJECTION')=>{rejectStatus=value;rejectCode=code;},saved:async()=>(await loadState(db,principal.tenantId)).state};
}

test('lost and truncated success responses replay one durable request after reload, while a later intentional order remains possible',async t=>{
 for(const mode of ['lost','truncated']){
  const h=await fixture(t);h.setFailure(mode);await assert.rejects(h.submit(h.model));
  assert.equal((await h.saved()).orders.length,1);
  const reloaded=await h.create();assert.ok(reloaded.getPendingOrderSubmission());
  // Neither changed inputs nor current prices may change the unknown request.
  reloaded.state.prices.s1.p1=999;
  const result=await reloaded.submitOrder('s1',{p1:9},'2000-01-01','后来输入');
  assert.equal(result.items[0].qty,2);assert.equal(result.note,'原备注');
  assert.equal(h.calls[0].idempotencyKey,h.calls[1].idempotencyKey);
  assert.deepEqual(h.calls[0],h.calls[1]);
  assert.equal((await h.saved()).orders.length,1);assert.equal((await h.saved()).inventory.p1,18);
  assert.equal(reloaded.getPendingOrderSubmission(),null);
  const next=await h.create();assert.deepEqual({...next.state.cart},{});
  Object.assign(next.state,{cart:{p1:2},cartUnits:{p1:'箱'},cartDeliveryDate:'2099-12-01',cartNote:'原备注'});next.save();
  await h.submit(next);assert.equal((await h.saved()).orders.length,2);assert.notEqual(h.calls[2].idempotencyKey,h.calls[0].idempotencyKey);
 }
});

test('authentication failure keeps an uncertain submission; definitive validation rejection releases it',async t=>{
 const h=await fixture(t);await assert.rejects(h.submit(h.model));const original=h.calls[0].idempotencyKey;
 const reloaded=await h.create();h.setRejection(401);await assert.rejects(h.submit(reloaded));assert.ok(reloaded.getPendingOrderSubmission());
 await h.submit(reloaded);assert.equal(h.calls.at(-1).idempotencyKey,original);assert.equal((await h.saved()).orders.length,1);
 const fresh=await fixture(t);fresh.setRejection(409);await assert.rejects(fresh.submit(fresh.model));assert.equal(fresh.model.getPendingOrderSubmission(),null);assert.equal((await fresh.saved()).orders.length,0);
 fresh.setFailure('');await fresh.submit(fresh.model);assert.notEqual(fresh.calls[0].idempotencyKey,fresh.calls[1].idempotencyKey);assert.equal((await fresh.saved()).orders.length,1);
});

test('request scope isolates accounts and storage refusal blocks the write before sending',async t=>{
 const h=await fixture(t);await assert.rejects(h.submit(h.model));
 const other=h.w.Cloud.createCloudModel({principal:{...h.principal,userId:'other-user'},...await getState(db,h.principal)});
 assert.equal(other.getPendingOrderSubmission(),null);
 const fresh=await fixture(t);
 Object.defineProperty(fresh.w,'localStorage',{value:{getItem:()=>null,setItem:()=>{throw new Error('Storage disabled');},removeItem(){}}});
 const blocked=await fresh.create();await assert.rejects(blocked.submitOrder('s1',{p1:2},'2099-12-01',''),/无法保存提交状态/);assert.equal(fresh.calls.length,0);
});

test('a client upgrade gate preserves the original uncertain request without an automatic state refresh',async t=>{
 const h=await fixture(t);await assert.rejects(h.submit(h.model));const original=h.calls[0].idempotencyKey;
 const reloaded=await h.create();h.setRejection(409,'CLIENT_UPDATE_REQUIRED');
 await assert.rejects(h.submit(reloaded),error=>error.code==='CLIENT_UPDATE_REQUIRED'&&error.submissionUncertain);
 assert.equal(h.stateReads(),0);assert.equal(reloaded.getPendingOrderSubmission().requestId,original);
 const upgraded=await h.create();await h.submit(upgraded);
 assert.equal(h.calls.at(-1).idempotencyKey,original);assert.equal((await h.saved()).orders.length,1);
});

test('the real store page restores recovery controls and replays even after cutoff with an empty current cart',async t=>{
 const h=await fixture(t);await assert.rejects(h.submit(h.model));
 const draftKey=`kuraflow-draft:${h.principal.tenantId}:${h.principal.userId}`;
 h.w.localStorage.setItem(draftKey,JSON.stringify({cart:{},cartUnits:{},cartDeliveryDate:'2099-12-01',activeStoreId:'s1'}));
 h.w.__KURAFLOW_SESSION__={principal:h.principal,...await getState(db,h.principal)};
 h.w.__KURAFLOW_SESSION__.state.prices.s1.p1=null;
 h.w.structuredClone=structuredClone;h.w.CSS={escape:String};h.w.matchMedia=()=>({matches:false,addEventListener(){},removeEventListener(){}});h.w.ResizeObserver=class{observe(){}disconnect(){}};h.w.scrollTo=()=>{};h.w.HTMLElement.prototype.scrollIntoView=()=>{};
 h.w.Date.now=()=>Date.parse('2100-01-01T10:00:00+09:00');
 h.w.__KURAFLOW_FLOW_ENABLED__=false;h.w.__KURAFLOW_UI_FEATURES__={notificationsEnabled:false};
 h.w.eval(appBundle);
 const button=h.w.document.querySelector('[data-action="submit-order"]');
 assert.equal(button.textContent,'核对上次提交');assert.equal(button.disabled,false);
 assert.equal(h.w.document.getElementById('delivery-date').value,'2099-12-01');
 assert.equal(h.w.document.getElementById('order-note').disabled,true);
 assert.equal(h.w.document.querySelector('[data-order-submit-status]').hidden,false);
 assert.match(h.w.document.querySelector('.cart-line-quote').textContent,/100/);
 button.click();for(let i=0;i<100&&!h.w.document.querySelector('.order-cards,.daily-order-card');i++)await tick();
 for(let i=0;i<100&&!h.w.document.querySelector('.toast');i++)await tick();
 assert.equal(h.calls.length,2);assert.equal(h.calls[0].idempotencyKey,h.calls[1].idempotencyKey);
 assert.equal((await h.saved()).orders.length,1);assert.match(h.w.document.getElementById('toast-container').textContent,/订货结果已确认/);
});

test('a queued second-tab recovery replays the captured request and preserves a newer draft after the first tab confirms',async t=>{
 const dom=new JSDOM('',{url:'https://order-lock.test',runScripts:'outside-only'}),w=dom.window;t.after(()=>w.close());
 let queue=Promise.resolve(),turn=0,releaseSecond;const secondGate=new Promise(resolve=>releaseSecond=resolve);
 Object.defineProperty(w.navigator,'locks',{value:{request(_name,run){const current=++turn;const job=queue.then(async()=>{if(current===2)await secondGate;return run();});queue=job.catch(()=>{});return job;}}});
 const principal={role:'store',tenantId:'lock-review',storeId:'s1',userId:'owner'};
 const state={version:2,products:[{id:'p1',unit:'箱',name:'合成商品',stock:20}],stores:[{id:'s1',name:'合成门店'}],orders:[],documents:[],inventory:{p1:20},prices:{s1:{p1:100}},quoteMeta:{s1:{p1:{taxBasis:'exclusive',taxRate:.08}}},storeAllocations:{},cart:{},cartUnits:{},settings:{}};
 const key='kuraflow-draft:lock-review:owner',original={cart:{p1:2},cartUnits:{p1:'箱'},cartDeliveryDate:'2099-12-01',cartNote:'原备注',activeStoreId:'s1'};w.localStorage.setItem(key,JSON.stringify(original));
 let releaseFirst,started;const firstGate=new Promise(resolve=>releaseFirst=resolve),firstStarted=new Promise(resolve=>started=resolve),calls=[],committed=new Map();let revision=0;
 w.fetch=async(_path,options)=>{const body=JSON.parse(options.body);calls.push(body);let result=committed.get(body.idempotencyKey);if(!result){result={id:'order-'+(++revision),storeId:'s1',items:[{productId:'p1',qty:body.args[1].p1}]};committed.set(body.idempotencyKey,result);state.orders.push(result);state.inventory.p1-=body.args[1].p1;}if(calls.length===1){started();await firstGate;}return Response.json({state:structuredClone(state),revision,result});};
 w.eval(cloudBundle);const session=()=>({principal,state:structuredClone(state),revision}),a=w.Cloud.createCloudModel(session()),b=w.Cloud.createCloudModel(session());
 const submit=model=>model.submitOrder('s1',model.state.cart,model.state.cartDeliveryDate,model.state.cartNote);
 const first=submit(a);await firstStarted;assert.ok(b.getPendingOrderSubmission());const recovery=submit(b);releaseFirst();await first;
 const newer={...original,cart:{p1:3},cartNote:'稍后创建的新草稿'};w.localStorage.setItem(key,JSON.stringify(newer));releaseSecond();await recovery;
 assert.equal(calls.length,2);assert.equal(calls[0].idempotencyKey,calls[1].idempotencyKey);assert.equal(state.orders.length,1);assert.equal(state.inventory.p1,18);
 assert.deepEqual(JSON.parse(w.localStorage.getItem(key)),newer);assert.equal(b.state.cart.p1,3);assert.equal(b.state.cartNote,newer.cartNote);
});

test('recovery retains a removed sale unit and quote while the current catalogue shows no quantity in its replacement unit',async t=>{
 const h=await fixture(t),admin={role:'admin',tenantId:h.principal.tenantId,userId:'synthetic-admin'};
 const command=(type,args)=>executeCommand(db,admin,{type,args,idempotencyKey:crypto.randomUUID()});
 await command('setSaleUnits',['p1',[{unit:'箱',perBase:1},{unit:'包',perBase:10}]]);
 const first=await h.create();Object.assign(first.state,{cart:{p1:2},cartUnits:{p1:'包'},cartDeliveryDate:'2099-12-01',cartNote:'原备注'});first.save();
 await assert.rejects(h.submit(first));assert.equal(h.calls[0].args[4].p1,'包');assert.equal(h.calls[0].expectedQuotes.p1.price,10);
 await command('setSaleUnits',['p1',[{unit:'箱',perBase:1}]]);
 const restored=await h.create();assert.equal(restored.getCartUnit('p1'),'箱');assert.throws(()=>restored.getUnitOrderableStock('s1','p1','包'),/不支持/);
 const pending=restored.getPendingOrderSubmission();assert.deepEqual(Object.keys(pending).sort(),['deliveryDate','requestId','units']);assert.equal(pending.units.p1,'包');pending.units.p1='箱';assert.equal(restored.getPendingOrderSubmission().units.p1,'包');
 h.w.__KURAFLOW_SESSION__={principal:h.principal,...await getState(db,h.principal)};
 h.w.structuredClone=structuredClone;h.w.CSS={escape:String};h.w.matchMedia=query=>({matches:query==='(max-width:720px)',addEventListener(){},removeEventListener(){}});h.w.ResizeObserver=class{observe(){}disconnect(){}};h.w.scrollTo=()=>{};h.w.HTMLElement.prototype.scrollIntoView=()=>{};
 h.w.__KURAFLOW_FLOW_ENABLED__=false;h.w.__KURAFLOW_UI_FEATURES__={notificationsEnabled:false};h.w.eval(appBundle);
 const d=h.w.document,cart=d.querySelector('.cart-panel [data-cart-line="p1"]'),catalogue=d.querySelector('.quick-order-row');
 assert.match(cart.querySelector('.cart-line-quote').textContent,/10.*包/);assert.equal(cart.querySelector('[data-cart-input]').value,'2');assert.match(cart.querySelector('[data-cart-input]').getAttribute('aria-label'),/包/);assert.equal(cart.querySelector('[data-cart-input]').disabled,true);
 assert.equal(catalogue.querySelector('[data-cart-input]').value,'0');assert.match(catalogue.querySelector('[data-cart-input]').getAttribute('aria-label'),/箱/);assert.equal(catalogue.querySelector('.quick-amount').textContent,'—');
 d.querySelector('.mobile-cart-bar [data-action="cart-scroll"]').click();for(let i=0;i<100&&!d.querySelector('.cart-panel.is-mobile-open');i++)await tick();
 await command('setUnitQuote',['s1','p1','箱',101,'exclusive',.08]);h.w.dispatchEvent(new h.w.Event('focus'));
 for(let i=0;i<30;i++)await tick();
 assert.equal(d.querySelector('.cart-panel [data-cart-input]').value,'2');assert.match(d.querySelector('.cart-line-quote').textContent,/10.*包/);assert.equal(d.querySelector('.quick-order-row [data-cart-input]').value,'0');
 d.querySelector('[data-action="submit-order"]').click();for(let i=0;i<100&&!d.querySelector('.toast');i++)await tick();
 assert.equal(h.calls.length,2);assert.deepEqual(h.calls[1],h.calls[0]);assert.equal((await h.saved()).orders.length,1);assert.match(d.getElementById('toast-container').textContent,/订货结果已确认/);
});
