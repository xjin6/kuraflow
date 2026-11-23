import {projectRoot,browserSources} from '../../scripts/lib/project-paths.mjs';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {setImmediate as nextTurn} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {JSDOM,VirtualConsole} from 'jsdom';

const root=projectRoot;
const bundles=await Promise.all(['app.js','platform-app.js'].map(async entry=>(await build({
  absWorkingDir:root,entryPoints:[browserSources[entry]],bundle:true,write:false,format:'iife',target:'es2022',logLevel:'silent',
  plugins:[{name:'synthetic-business-data',setup(builder){builder.onResolve({filter:/business-data\.js$/},()=>({path:fileURLToPath(new URL('../../src/shared/cloud-seed.js',import.meta.url))}));}}],
})).outputFiles[0].text));
const response=(data,status=200)=>({ok:status>=200&&status<300,status,json:async()=>data});
const principal=(changes={})=>({id:'person-owner',userId:'person-owner',role:'admin',accountRole:'owner',tenantId:'tenant-test',storeId:null,displayName:'测试负责人',name:'测试负责人',avatarUrl:'/api/account-avatar?account=person-owner&v=2',avatarVersion:2,organizationAvatarUrl:'/api/organization-avatar?tenant=tenant-test&v=4',organizationAvatarVersion:4,...changes});
const makeState=()=>({version:2,products:[],stores:[{id:'store-a',name:'测试门店',contact:'店长',city:'大阪市',address:'大阪市テスト1-1',phone:'000-0000-0000'}],orders:[],documents:[],prices:{},quoteMeta:{},unitQuotes:{},inventory:{},storeAllocations:{},reminders:[],manualTasks:[],priceHistory:[],materialSummary:{},settings:{companyName:'测试厨房',currency:'JPY',language:'zh-CN'},cart:{},cartUnits:{},activeStoreId:'store-a'});
async function until(condition,label='the UI did not settle'){
  for(let i=0;i<100;i++){if(condition())return;await nextTurn();}
  assert.fail(label);
}
function click(document,selector){const node=document.querySelector(selector);assert.ok(node,selector);node.click();return node;}
async function fixture(t,{platform=false,url='https://profile.example.test/?page=overview',person=principal(),initialState=null,features={},requestOverride=null,now=null,storedDraft=null}={}){
  const errors=[],calls=[],console=new VirtualConsole();console.on('jsdomError',error=>errors.push(error));
  const dom=new JSDOM('<!doctype html><div id="app"></div><div id="overlay-root"></div><div id="toast-container"></div>',{url,runScripts:'outside-only',pretendToBeVisual:true,virtualConsole:console});
  const {window}=dom,state=initialState||makeState();
  if(now)window.Date.now=now;
  if(storedDraft)window.localStorage.setItem(`kuraflow-draft:${person.tenantId}:${person.userId}`,JSON.stringify(storedDraft));
  window.matchMedia=()=>({matches:true,addEventListener(){},removeEventListener(){},addListener(){},removeListener(){}});
  window.ResizeObserver=class{observe(){}unobserve(){}disconnect(){}};
  window.scrollTo=()=>{};window.HTMLElement.prototype.scrollIntoView=()=>{};
  window.__KURAFLOW_FLOW_ENABLED__=false;window.__KURAFLOW_UI_FEATURES__=features;
  if(platform)window.__KURAFLOW_ACCOUNT_PRINCIPAL__=person;
  else window.__KURAFLOW_SESSION__={principal:person,state,revision:1};
  window.fetch=async(path,options={})=>{
    const route=String(path),body=options.body?JSON.parse(options.body):undefined;calls.push({path:route,body});
    if(requestOverride){const result=requestOverride(route,body);if(result!==undefined)return await result;}
    if(route.startsWith('/api/notifications'))return response({items:[],unreadCount:0,through:0,hasMore:false});
    if(route==='/api/state')return response({principal:person,state,revision:1});
    if(route==='/api/flow/dispatch/status')return response({enabled:true,available:true,model:'test-model'});
    if(route==='/api/flow/status')return response({enabled:false,managed:true,connected:false});
    if(route==='/api/platform/kitchens')return response({kitchens:[{id:'tenant-test',name:'测试厨房',owner_name:'测试负责人',active:1,seats:0,avatarUrl:null,avatarVersion:0}]});
    if(route.startsWith('/api/team/list?')){
      const params=new URL(route,'https://profile.example.test').searchParams,storeId=params.get('store')||null;
      if(platform&&!params.get('tenant'))return response({organization:{tenantId:null,name:'平台端'},accounts:[{id:person.userId,name:person.displayName,role:'platform',accountRole:person.accountRole,tenantId:null,storeId:null,status:'active',avatarUrl:person.avatarUrl,avatarVersion:person.avatarVersion}],stores:[],storeId:null,canManage:person.accountRole==='owner',needsSetup:false,limit:null});
      return response({organization:{tenantId:'tenant-test',name:'测试厨房',avatarUrl:person.organizationAvatarUrl||null,avatarVersion:person.organizationAvatarVersion||0},accounts:[{id:storeId?'store-owner':person.userId,name:storeId?'店长':person.displayName,role:storeId?'store':'admin',accountRole:'owner',tenantId:'tenant-test',storeId,status:'active',avatarUrl:storeId?null:person.avatarUrl,avatarVersion:storeId?0:person.avatarVersion}],stores:state.stores,storeId,canManage:person.accountRole==='owner',needsSetup:false,limit:3});
    }
    if(route==='/api/admin/store-code')return response({storeId:'store-a',accessCode:'TEST-ONLY-CODE-0001'});
    throw new Error('Unexpected test request '+route);
  };
  t.after(()=>{window.close();assert.deepEqual(errors,[],'the shell must not raise DOM exceptions or navigate natively');});
  window.eval(bundles[platform?1:0]);
  await until(()=>window.document.querySelector('.sidebar-profile'));
  return {window,document:window.document,calls};
}

test('store delivery date defaults to today before Tokyo 04:00 and tomorrow at cutoff',async t=>{
  for(const [now,expected] of [['2026-11-02T03:59:59+09:00','2026-11-02'],['2026-11-02T04:00:00+09:00','2026-11-03']]){
    const h=await fixture(t,{url:'https://profile.example.test/?login=store&page=products',person:principal({role:'store',storeId:'store-a'}),now:()=>Date.parse(now)});
    const date=h.document.getElementById('delivery-date');assert.equal(date.value,expected);assert.equal(date.min,expected);
  }
});

test('a checkout left open across cutoff is rejected before sending and retains its draft',async t=>{
  let time=Date.parse('2026-11-02T03:59:59+09:00');const state=makeState();state.products=[{id:'p1',name:'截止测试',unit:'袋',category:'冷冻品',stockUnlimited:true}];state.prices={'store-a':{p1:100}};state.cart={p1:2};state.cartNote='保留备注';
  const h=await fixture(t,{url:'https://profile.example.test/?login=store&page=products',person:principal({role:'store',storeId:'store-a'}),initialState:state,now:()=>time});
  assert.equal(h.document.getElementById('delivery-date').value,'2026-11-02');time=Date.parse('2026-11-02T04:00:00+09:00');click(h.document,'[data-action="submit-order"]');
  await until(()=>h.document.querySelector('.toast.error'));
  assert.match(h.document.querySelector('.toast.error').textContent,/截单/);assert.equal(h.calls.filter(row=>row.path==='/api/commands').length,0);assert.equal(h.document.getElementById('order-note').value,'保留备注');
});

test('cancelled orders stay visible in management daily filters and details without fulfillment or PDF actions',async t=>{
  const state=makeState();state.orders=[{id:'cancelled-test',storeId:'store-a',deliveryDate:'2026-11-02',submittedAt:'2026-11-01T10:00:00Z',stage:'cancelled',cancelledAt:'2026-11-01T11:00:00Z',editVersion:1,items:[{productId:'old-product',productName:'原商品',unit:'袋',qty:2,price:100,taxBasis:'unspecified',taxRate:null}],shipping:0,shippingTax:0}];
  const h=await fixture(t,{url:'https://profile.example.test/?page=orders&date=2026-11-02',initialState:state,now:()=>Date.parse('2026-11-02T10:00:00+09:00')});
  assert.match(h.document.querySelector('[data-status="cancelled"]').textContent,/已撤销\s*1/);click(h.document,'[data-status="cancelled"]');await nextTurn();
  assert.match(h.document.querySelector('[data-cancelled-order]').textContent,/测试门店.*cancelled-test/s);assert.equal(h.document.querySelector('[data-action="stage"],[data-action="order-pdf"],[data-action="daily-order-pdf"]'),null);
  const detail=await fixture(t,{url:'https://profile.example.test/?page=orders&order=cancelled-test',initialState:state});
  assert.match(detail.document.querySelector('[data-cancelled-order]').textContent,/不计入配送和结算/);assert.equal(detail.document.querySelector('[data-action="stage"],[data-action="order-pdf"],[data-action="pack-line"]'),null);
  await nextTurn();
});

for (const scenario of [
  {label:'management inventory',query:'?page=catalogue',id:'catalogue-search'},
  {label:'management pricing',query:'?page=catalogue&tab=pricing',id:'catalogue-search'},
  {label:'management orders',query:'?page=orders',id:'list-search'},
  {label:'store ordering',query:'?view=client',id:'product-search',store:true},
  {label:'platform customers',query:'?login=platform',id:'accounts-search',platform:true},
]) test(`${scenario.label} waits for Chinese IME commit before replacing its search field`,async t=>{
  const person=principal(scenario.platform?{role:'platform',tenantId:null}:scenario.store?{role:'store',storeId:'store-a'}:{});
  const {window,document}=await fixture(t,{url:'https://profile.example.test/'+scenario.query,person,platform:scenario.platform});
  await until(()=>document.getElementById(scenario.id));
  const field=document.getElementById(scenario.id);field.focus();
  field.value='n';field.dispatchEvent(new window.InputEvent('input',{bubbles:true}));
  field.dispatchEvent(new window.CompositionEvent('compositionstart',{bubbles:true}));
  field.value='niugu';field.dispatchEvent(new window.InputEvent('input',{bubbles:true,isComposing:true}));
  await new Promise(resolve=>setTimeout(resolve,240));
  assert.equal(document.getElementById(scenario.id),field,'composition must keep the original input node');
  assert.equal(document.activeElement,field);
  field.value='牛骨';field.setSelectionRange(2,2);
  field.dispatchEvent(new window.CompositionEvent('compositionend',{bubbles:true,data:'牛骨'}));
  field.dispatchEvent(new window.InputEvent('input',{bubbles:true,data:'牛骨'}));
  await new Promise(resolve=>setTimeout(resolve,240));
  const next=document.getElementById(scenario.id);
  assert.notEqual(next,field,'search still updates the page after commit');
  assert.equal(next.value,'牛骨');assert.equal(document.activeElement,next);assert.equal(next.selectionStart,2);
});

test('management uses a list icon and the personal footer opens its own employee scope',async t=>{
  const {document,calls,window}=await fixture(t);
  assert.equal(document.title,'测试厨房 · 管理工作台 | 倉流');
  assert.doesNotMatch(document.title,/每度商事/,'each tenant receives its own browser title');
  const todo=document.querySelector('.nav-list [data-page="tasks"]');assert.ok(todo);
  assert.equal(todo.querySelectorAll('svg circle').length,3,'the todo navigation uses bullet markers');
  assert.equal(document.querySelector('.nav-list [data-page="team"]'),null);
  const footer=document.querySelector('.sidebar-footer [data-action="open-own-team"]');
  assert.equal(footer.tagName,'BUTTON');assert.ok(footer.getAttribute('aria-label'));
  assert.equal(footer.querySelector('img').getAttribute('src'),'/api/account-avatar?account=person-owner&v=2');
  assert.equal(document.querySelector('.workspace-avatar img').getAttribute('src'),'/api/organization-avatar?tenant=tenant-test&v=4');
  click(document,'.sidebar-footer [data-action="open-own-team"]');
  await until(()=>document.querySelector('.accounts-table'));
  assert.equal(window.location.search,'?page=team');
  assert.equal(document.querySelector('#accounts-store'),null,'the management employee page cannot switch to stores');
  const reads=calls.filter(call=>call.path.startsWith('/api/team/list?'));
  assert.ok(reads.length);assert.ok(reads.every(call=>!new URL(call.path,window.location.origin).searchParams.has('store')));
});
test('management order date calendar loads complete server counts without changing the selected filter',async t=>{
 const {document,calls,window}=await fixture(t,{url:'https://profile.example.test/?page=orders&date=2026-11-05',now:()=>Date.parse('2026-11-05T10:00:00+09:00'),requestOverride:route=>route.startsWith('/api/order-calendar?')?response({counts:[{date:'2026-11-05',count:7}]}):undefined});
 document.querySelector('.ui-date-trigger').click();await until(()=>document.querySelector('[data-date="2026-11-05"] .ui-calendar-order-count')?.textContent==='7');
 assert.equal(document.querySelector('#admin-date').value,'2026-11-05');assert.equal(new URLSearchParams(window.location.search).get('date'),null);
 const request=calls.find(call=>call.path.startsWith('/api/order-calendar?'));assert.ok(request);assert.equal(new URL(request.path,window.location.origin).searchParams.has('store'),false);
 const calendar=document.querySelector('.ui-calendar');document.querySelector('[data-date="2026-11-06"]').click();
 await until(()=>document.querySelector('#admin-date')?.value==='2026-11-06');await nextTurn();
 assert.equal(document.querySelector('.ui-calendar'),calendar);assert.equal(document.querySelector('#admin-date').value,'2026-11-06');
 assert.equal(document.querySelector('[data-date="2026-11-06"]').getAttribute('aria-selected'),'true');
});
test('store delivery calendar reads only its store and stays open after selection',async t=>{
 const state=makeState();state.products=[{id:'p1',name:'测试货品',unit:'袋',category:'冷冻品',stockUnlimited:true}];state.prices={'store-a':{p1:100}};state.cart={p1:1};state.cartDeliveryDate='2030-01-02';
 const {document,calls}=await fixture(t,{url:'https://profile.example.test/?view=client',person:principal({role:'store',storeId:'store-a'}),initialState:state,requestOverride:route=>route.startsWith('/api/order-calendar?')?response({counts:[{date:'2030-01-03',count:2}]}):undefined});
 document.querySelector('#delivery-date').parentElement.querySelector('.ui-date-trigger').click();await until(()=>document.querySelector('[data-date="2030-01-03"] .ui-calendar-order-count')?.textContent==='2');
 const request=calls.find(call=>call.path.startsWith('/api/order-calendar?'));assert.equal(new URL(request.path,'https://profile.example.test').searchParams.get('store'),'store-a');
 const menu=document.querySelector('.ui-calendar');document.querySelector('[data-date="2030-01-03"]').click();await nextTurn();
 assert.equal(document.querySelector('.ui-calendar'),menu);assert.equal(document.querySelector('#delivery-date').value,'2030-01-03');
});

test('management store cards omit employee management while the personal footer remains available',async t=>{
  const {document}=await fixture(t,{url:'https://profile.example.test/?page=stores&tab=stores'});
  const card=document.querySelector('.store-card[data-store-card="store-a"]');assert.ok(card);
  assert.equal(document.querySelector('[data-action="manage-store-team"][data-id="store-a"]'),null,'store cards do not expose employee management');
  assert.equal(card.querySelector('.store-city').textContent,'大阪市テスト1-1');
  assert.equal([...card.querySelectorAll('.store-card-info > div > span')].some(node=>node.textContent==='配送地址'),false);
  const footerActions=[...document.querySelectorAll('.store-card-footer [data-action]')].map(node=>node.dataset.action);
  assert.deepEqual(footerActions,['edit-store','store-settlement','store-prices']);
  assert.ok(document.querySelector('.sidebar-footer button[data-action="open-own-team"]'));
  await nextTurn();
});

test('ordinary management members keep their personal entry without store staff or kitchen-avatar controls',async t=>{
  const {document}=await fixture(t,{url:'https://profile.example.test/?page=stores&tab=stores',person:principal({userId:'member-one',id:'member-one',accountRole:'member',displayName:'测试员工',avatarUrl:null,avatarVersion:0})});
  assert.equal(document.querySelector('[data-action="manage-store-team"]'),null);
  assert.equal(document.querySelector('[data-action="organization-avatar"]'),null);
  assert.ok(document.querySelector('.sidebar-footer button[data-action="open-own-team"]'));
  assert.equal(document.querySelector('.topbar button[data-action="open-own-team"]'), null);
});

test('store cart opens as one mobile sheet, retains draft fields and restores its fixed bar when closed',async t=>{
  const state=makeState();state.products=[{id:'p1',name:'带有长规格名称的订货商品',unit:'袋',category:'冷冻品',stockUnlimited:true}];state.prices={'store-a':{p1:1280}};state.cart={p1:2};state.cartNote='请联系收货人';state.cartDeliveryDate='2026-11-02';
  const person=principal({role:'store',storeId:'store-a'}),{window,document}=await fixture(t,{url:'https://profile.example.test/?view=client',person,initialState:state,now:()=>Date.parse('2026-11-01T10:00:00+09:00')});
  const panel=document.querySelector('.cart-panel'),shortcut=document.querySelector('.mobile-cart-bar');assert.ok(panel);assert.ok(shortcut);
  assert.equal(panel.querySelector('#order-note').value,'请联系收货人');assert.equal(panel.querySelector('#delivery-date').value,'2026-11-02');
  assert.equal(panel.querySelector('.cart-line-amount').textContent,'￥2,560');assert.ok(panel.querySelector('.cart-submit'));assert.equal(panel.querySelector('.cart-hint'),null);
  assert.equal(shortcut.hidden,false);assert.equal(panel.classList.contains('is-mobile-open'),false);
  click(document,'.mobile-cart-bar [data-action="cart-scroll"]');await until(()=>panel.classList.contains('is-mobile-open'));
  assert.equal(shortcut.hidden,true);assert.equal(panel.getAttribute('role'),'dialog');assert.equal(document.querySelectorAll('#delivery-date').length,1);assert.equal(document.querySelectorAll('#order-note').length,1);
  const note=panel.querySelector('#order-note'),date=panel.querySelector('#delivery-date'),quantity=panel.querySelector('[data-cart-input="p1"]');
  click(document,'.cart-panel [data-action="cart-plus"]');await until(()=>quantity.value==='3');assert.strictEqual(panel.querySelector('#order-note'),note);assert.strictEqual(panel.querySelector('#delivery-date'),date);assert.strictEqual(panel.querySelector('[data-cart-input="p1"]'),quantity);assert.equal(document.querySelector('.quick-order-row [data-cart-input="p1"]').value,'3');
  click(document,'.cart-panel [data-action="cart-close"]');await until(()=>!panel.classList.contains('is-mobile-open'));assert.equal(panel.classList.contains('is-mobile-open'),false);assert.equal(shortcut.hidden,false);
  assert.equal(panel.querySelector('#order-note').value,'请联系收货人');assert.equal(panel.querySelectorAll('[data-action="remove-cart"]').length,1);
});

test('store orders deep link defaults to the complete daily group and keeps header controls stable when switching views',async t=>{
  const state=makeState();state.products=[{id:'p1',name:'牛骨',unit:'KG',spec:'15KG/箱'}];
  const row=(id,storeId,qty)=>({id,storeId,deliveryDate:'2026-10-30',submittedAt:'2026-10-29T01:00:00Z',stage:'pending',items:[{productId:'p1',productName:'牛骨',unit:'KG',qty,price:200,taxBasis:'exclusive',taxRate:.08}]});
  state.orders=[row('a','store-a',2),row('b','store-a',3),row('other','other-store',100)];
  const {document,window}=await fixture(t,{url:'https://profile.example.test/?login=store&page=my-orders',person:principal({role:'store',storeId:'store-a'}),initialState:state});
  await until(()=>document.querySelector('.daily-order-card'));
  assert.equal(document.querySelector('h1').textContent,'我的订单');assert.equal(document.querySelectorAll('.daily-order-card').length,1);
  assert.match(document.querySelector('.daily-product-qty').textContent,/5\s+KG/);
  const action=document.querySelector('[data-action="client-products"]').outerHTML;
  click(document,'[data-action="order-view"][data-view="individual"]');
  await until(()=>document.querySelector('.order-cards'));
  assert.equal(document.querySelectorAll('.order-cards > .order-card').length,2);
  assert.equal(document.querySelector('[data-action="client-products"]').outerHTML,action);
  assert.equal(new URL(window.location.href).searchParams.get('orderView'),'individual');
  click(document,'[data-action="order-view"][data-view="daily"]');
  await until(()=>document.querySelector('.daily-order-card'));
  assert.equal(document.querySelector('[data-action="client-products"]').outerHTML,action);
});

test('individual store orders retain saved item names and units when catalogue changes or items disappear',async t=>{
  const state=makeState();state.products=[{id:'p1',name:'改名后的目录商品',unit:'KG',spec:'新规格'}];
  state.orders=[{id:'history-one',storeId:'store-a',deliveryDate:'2026-10-30',submittedAt:'2026-10-29T01:00:00Z',stage:'delivered',items:[
    {productId:'p1',productName:'下单时的商品名',unit:'箱',qty:2,price:100},
    {productId:'no-catalogue-row',productName:'已归档商品',unit:'袋',qty:1,price:50},
  ]}];
  const {document}=await fixture(t,{url:'https://profile.example.test/?login=store&page=my-orders&orderView=individual',person:principal({role:'store',storeId:'store-a'}),initialState:state});
  await until(()=>document.querySelector('.order-line-summary'));
  const text=document.querySelector('.order-line-summary').textContent;
  assert.match(text,/下单时的商品名/);assert.match(text,/已归档商品/);assert.match(text,/2\s+箱/);assert.doesNotMatch(text,/改名后的目录商品/);
});

for(const failure of ['network','validation'])test(`slow order submission retains navigation locks and handles ${failure} failure according to certainty`,async t=>{
  const state=makeState();state.products=[{id:'p1',name:'待提交商品',unit:'袋',category:'冷冻品',stockUnlimited:true,saleUnits:[{unit:'袋',perBase:1},{unit:'箱',perBase:.1}]}];state.prices={'store-a':{p1:100}};state.cart={p1:2};state.cartNote='原备注';state.cartDeliveryDate='2030-01-02';
  let resolveSubmission,rejectSubmission;const waiting=new Promise((resolve,reject)=>{resolveSubmission=resolve;rejectSubmission=reject;}),sent=[];
  const {document,window}=await fixture(t,{url:'https://profile.example.test/?login=store&page=products',person:principal({role:'store',storeId:'store-a'}),initialState:state,requestOverride:(route,body)=>{if(route==='/api/commands'){sent.push(body);return waiting;}}});
  document.querySelector('#order-note').dispatchEvent(new window.Event('input',{bubbles:true}));
  document.querySelector('[data-action="submit-order"]').click();await until(()=>sent.length===1);
  for(const selector of ['[data-cart-input]','[data-cart-unit]','#delivery-date','#order-note','[data-action="cart-plus"]','[data-action="submit-order"]'])assert.equal(document.querySelector(selector).disabled,true,selector);
  click(document,'.nav-list [data-page="my-orders"]');await until(()=>document.querySelector('h1')?.textContent==='我的订单');
  click(document,'[data-action="client-products"]');await until(()=>document.querySelector('[data-cart-input]'));
  assert.equal(document.querySelector('[data-cart-input]').disabled,true);assert.equal(document.querySelector('#order-note').value,'原备注');
  if(failure==='network')rejectSubmission(new TypeError('simulated network failure'));
  else resolveSubmission(response({error:'明确拒绝本次保存'},400));
  await until(()=>!document.querySelector('[data-action="submit-order"]').disabled);
  const uncertain=failure==='network';
  assert.equal(document.querySelector('[data-cart-input]').value,'2');assert.equal(document.querySelector('[data-cart-input]').disabled,uncertain);assert.equal(document.querySelector('#order-note').value,'原备注');assert.equal(document.querySelector('#order-note').disabled,uncertain);assert.equal(sent.length,1);
  assert.equal(document.querySelector('[data-action="submit-order"]').textContent.includes('核对上次提交'),uncertain);
  assert.equal(document.querySelector('[data-order-submit-status]').hidden,!uncertain);
  assert.match(window.localStorage.getItem('kuraflow-draft:tenant-test:person-owner'),/原备注/);
});

test('platform retains customer employee support and its footer opens platform staff with avatar editing',async t=>{
  const person=principal({role:'platform',tenantId:null,organizationAvatarUrl:null,organizationAvatarVersion:0});
  const {document}=await fixture(t,{platform:true,url:'https://profile.example.test/?login=platform',person});
  await until(()=>document.querySelector('[data-action="accounts-kitchen-team"]'));
  assert.ok(document.querySelector('.nav-list [data-action="platform-stores"]'));
  assert.equal(document.querySelector('.nav-list [data-action="platform-team"]'),null);
  const footer=document.querySelector('.sidebar-footer [data-action="platform-own-team"]');assert.equal(footer.tagName,'BUTTON');
  assert.equal(footer.querySelector('img').getAttribute('src'),person.avatarUrl);
  footer.click();
  await until(()=>document.querySelector('[data-action="accounts-staff-new"]'));
  assert.equal(document.querySelector('#accounts-tenant'),null);
  assert.equal(document.querySelector('#accounts-store'),null);
  document.querySelector(`[data-member-id="${person.userId}"] [data-action="accounts-person-avatar"]`).click();
  await until(()=>document.querySelector('#accounts-avatar-form'));
  assert.equal(document.querySelector('#modal-title').textContent,'个人头像');
  assert.equal(document.querySelector('#account-avatar-file').accept,'image/png,image/jpeg,image/webp,image/heic,image/heif,.heic,.heif');
});

test('dispatch is hidden by default, rejects direct page entry and updates the menu on feature changes',async t=>{
  const {window,document}=await fixture(t,{url:'https://profile.example.test/?page=dispatch'});
  assert.equal(document.querySelector('[data-page="dispatch"]'),null);assert.equal(document.querySelector('h1').textContent,'经营概览');assert.equal(new URL(window.location.href).searchParams.get('page'),'overview');
  window.document.dispatchEvent(new window.CustomEvent('kuraflow:ui-features',{detail:{dispatchEnabled:true}}));
  assert.ok(document.querySelector('.nav-list [data-page="dispatch"]'));click(document,'.nav-list [data-page="dispatch"]');await until(()=>document.querySelector('.dispatch-workspace'));
  assert.equal(document.querySelector('h1').textContent,'开货纳品');
  const draft=document.querySelector('[data-dispatch-field="text"]');draft.value='保留我的草稿';draft.dispatchEvent(new window.Event('input',{bubbles:true}));
  window.document.dispatchEvent(new window.CustomEvent('kuraflow:ui-features',{detail:{dispatchEnabled:false}}));
  assert.equal(document.querySelector('.nav-list [data-page="dispatch"]'),null);assert.equal(document.querySelector('.dispatch-workspace'),null);assert.equal(document.querySelector('h1').textContent,'经营概览');
  assert.match(window.sessionStorage.getItem('kuraflow-dispatch:'+JSON.stringify(['tenant-test','person-owner'])),/保留我的草稿/);
});

test('new management visits ignore stale date-only bookmarks and use the current Tokyo day',async t=>{
 const h=await fixture(t,{url:'https://profile.example.test/?page=orders&date=2026-10-17',now:()=>Date.parse('2026-11-15T15:05:00Z')});
 assert.equal(h.document.querySelector('#admin-date').value,'2026-11-16');assert.equal(new URLSearchParams(h.window.location.search).has('date'),false);
});
test('manual calendar selection survives same-day refresh; returning next Tokyo day updates without a data revision',async t=>{
 let now=Date.parse('2026-11-16T23:59:00+09:00');const h=await fixture(t,{url:'https://profile.example.test/?page=orders',now:()=>now});
 const input=h.document.querySelector('#admin-date');input.value='2026-10-17';input.dispatchEvent(new h.window.Event('change',{bubbles:true}));await until(()=>h.document.querySelector('#admin-date').value==='2026-10-17');
 h.window.dispatchEvent(new h.window.Event('focus'));await nextTurn();assert.equal(h.document.querySelector('#admin-date').value,'2026-10-17');
 now=Date.parse('2026-11-17T00:01:00+09:00');h.window.dispatchEvent(new h.window.Event('focus'));await until(()=>h.document.querySelector('#admin-date').value==='2026-11-17');assert.equal(new URLSearchParams(h.window.location.search).get('date'),'2026-11-17');await nextTurn();await nextTurn();
});
test('historical order and its explicit Back action retain the record day; menu entry returns to today',async t=>{
 const state=makeState();state.products=[{id:'p1',name:'历史商品',unit:'袋',category:'冷冻品'}];state.orders=[{id:'old',storeId:'store-a',deliveryDate:'2026-10-17',stage:'delivered',items:[{productId:'p1',productName:'历史商品',unit:'袋',qty:1,packedQty:1,price:100,taxBasis:'exclusive',taxRate:.08}]}];
 const h=await fixture(t,{url:'https://profile.example.test/?page=orders&order=old&date=2026-10-17',initialState:state,now:()=>Date.parse('2026-11-16T10:00:00+09:00')});
 assert.match(h.document.querySelector('.order-detail-facts').textContent,/2026-10-17/);click(h.document,'[data-action="order-list"]');await until(()=>h.document.querySelector('#admin-date'));assert.equal(h.document.querySelector('#admin-date').value,'2026-10-17');
 click(h.document,'.nav-item[data-page="orders"]');await until(()=>h.document.querySelector('#admin-date').value==='2026-11-16');
});
test('store visits normalize expired persisted dates while retaining products and notes',async t=>{
 const state=makeState();state.products=[{id:'p1',name:'测试货品',unit:'袋',category:'冷冻品',stockUnlimited:true}];state.prices={'store-a':{p1:100}};
 const h=await fixture(t,{url:'https://profile.example.test/?view=client&date=2026-10-17',person:principal({role:'store',storeId:'store-a'}),initialState:state,storedDraft:{cart:{p1:2},cartUnits:{p1:'袋'},cartNote:'保留我的备注',cartDeliveryDate:'2026-10-17'},now:()=>Date.parse('2026-11-16T10:00:00+09:00')});
 assert.equal(h.document.querySelector('#delivery-date').value,'2026-11-17');assert.equal(h.document.querySelector('#order-note').value,'保留我的备注');assert.equal(h.document.querySelector('.cart-lines [data-cart-input="p1"]').value,'2');
 const saved=JSON.parse(h.window.localStorage.getItem('kuraflow-draft:tenant-test:person-owner'));assert.equal(saved.cart.p1,2);assert.equal(saved.cartDeliveryDate,'2026-11-17');
});
test('store empty checkout advances at the cutoff on focus even when server revision stays unchanged',async t=>{
 let now=Date.parse('2026-11-16T03:59:00+09:00');const h=await fixture(t,{url:'https://profile.example.test/?view=client',person:principal({role:'store',storeId:'store-a'}),now:()=>now});assert.equal(h.document.querySelector('#delivery-date').value,'2026-11-16');
 now=Date.parse('2026-11-16T04:00:00+09:00');h.window.dispatchEvent(new h.window.Event('focus'));await until(()=>h.document.querySelector('#delivery-date').value==='2026-11-17');assert.equal(h.document.querySelector('#delivery-date').min,'2026-11-17');await nextTurn();await nextTurn();
});

test('successful store submission clears the remembered delivery day for the next new cart',async t=>{
 const state=makeState();state.products=[{id:'p1',name:'测试货品',unit:'袋',category:'冷冻品',stockUnlimited:true}];state.prices={'store-a':{p1:100}};
 const order={id:'new-order',storeId:'store-a',deliveryDate:'2030-01-02',submittedAt:'2026-11-16T00:00:00Z',stage:'pending',items:[{productId:'p1',productName:'测试货品',unit:'袋',qty:2,price:100,taxBasis:'unspecified',taxRate:null}]};
 const h=await fixture(t,{url:'https://profile.example.test/?view=client',person:principal({role:'store',storeId:'store-a'}),initialState:state,storedDraft:{cart:{p1:2},cartUnits:{p1:'袋'},cartNote:'本单备注',cartDeliveryDate:'2030-01-02'},now:()=>Date.parse('2026-11-16T03:00:00+09:00'),requestOverride:(route)=>route==='/api/commands'?response({state:{...state,orders:[order]},result:order,revision:2}):undefined});
 click(h.document,'[data-action="submit-order"]');await until(()=>h.document.querySelector('.daily-order-card'));
 assert.equal(JSON.parse(h.window.localStorage.getItem('kuraflow-draft:tenant-test:person-owner')).cartDeliveryDate,'');
 click(h.document,'.nav-item[data-page="products"]');await until(()=>h.document.querySelector('#delivery-date'));assert.equal(h.document.querySelector('#delivery-date').value,'2026-11-16');await nextTurn();
});

test('changing a filter also updates the browser-return snapshot rather than reviving its previous date',async t=>{
 const h=await fixture(t,{url:'https://profile.example.test/?page=orders',now:()=>Date.parse('2026-11-16T10:00:00+09:00')});
 h.window.history.replaceState({kuraflowView:{page:'orders',date:'2026-10-17',query:'',status:'all'}},'','?page=orders&date=2026-10-17');
 const input=h.document.querySelector('#admin-date');input.value='2026-11-14';input.dispatchEvent(new h.window.Event('change',{bubbles:true}));await until(()=>h.window.history.state.kuraflowView.date==='2026-11-14');
 h.window.dispatchEvent(new h.window.PopStateEvent('popstate',{state:h.window.history.state}));assert.equal(h.document.querySelector('#admin-date').value,'2026-11-14');await nextTurn();
});

test('a date deliberately selected after midnight is not overwritten by deferred rollover',async t=>{
 let now=Date.parse('2026-11-16T23:59:00+09:00');const h=await fixture(t,{url:'https://profile.example.test/?page=orders',now:()=>now});
 now=Date.parse('2026-11-17T00:01:00+09:00');const input=h.document.querySelector('#admin-date');input.value='2026-10-17';input.dispatchEvent(new h.window.Event('change',{bubbles:true}));await nextTurn();h.window.dispatchEvent(new h.window.Event('focus'));await nextTurn();await nextTurn();assert.equal(h.document.querySelector('#admin-date').value,'2026-10-17');
});


test('changing an active cart unit confirms before discarding its quantity and cancellation retains the draft',async t=>{
 const state=makeState();state.products=[{id:'p1',name:'牛骨',unit:'KG',category:'冷冻品',stockUnlimited:true,saleUnits:[{unit:'KG',perBase:1},{unit:'箱',perBase:1/15}]}];state.prices={'store-a':{p1:100}};state.cart={p1:2};state.cartNote='保留备注';
 const h=await fixture(t,{url:'https://profile.example.test/?view=client',person:principal({role:'store',storeId:'store-a'}),initialState:state});
 let select=h.document.querySelector('[data-cart-unit]');select.value='箱';select.dispatchEvent(new h.window.Event('change',{bubbles:true}));await until(()=>h.document.querySelector('[data-action="confirm-cart-unit"]'));
 assert.equal(h.document.querySelector('[data-cart-input="p1"]').value,'2');assert.equal(select.value,'KG');click(h.document,'#overlay-root [data-action="close"]');await until(()=>!h.document.querySelector('#overlay-root .modal'));assert.equal(h.document.querySelector('[data-cart-input="p1"]').value,'2');
 select=h.document.querySelector('[data-cart-unit]');select.value='箱';select.dispatchEvent(new h.window.Event('change',{bubbles:true}));await until(()=>h.document.querySelector('[data-action="confirm-cart-unit"]'));click(h.document,'[data-action="confirm-cart-unit"]');await until(()=>!h.document.querySelector('#overlay-root .modal')&&h.document.querySelector('[data-cart-input="p1"]').value==='0');assert.equal(h.document.querySelector('[data-cart-unit]').value,'箱');assert.equal(h.document.querySelector('[data-cart-input="p1"]').value,'0');assert.equal(h.document.querySelector('#order-note').value,'保留备注');
});

test('an open cart refreshes current quotes without replacing the active draft field',async t=>{
 const state=makeState();state.products=[{id:'p1',name:'商品',unit:'袋',category:'冷冻品',stockUnlimited:true}];state.prices={'store-a':{p1:100}};state.quoteMeta={'store-a':{p1:{taxBasis:'exclusive',taxRate:.08}}};state.cart={p1:2};state.cartNote='保留草稿';
 const person=principal({role:'store',storeId:'store-a'});let remote=null;
 const h=await fixture(t,{url:'https://profile.example.test/?view=client',person,initialState:state,requestOverride:route=>route==='/api/state'&&remote?response({principal:person,state:remote,revision:2}):undefined});
 click(h.document,'.mobile-cart-bar [data-action="cart-scroll"]');await until(()=>h.document.querySelector('.cart-panel.is-mobile-open'));const input=h.document.querySelector('#order-note');input.focus();
 remote={...state,prices:{'store-a':{p1:150}}};h.window.dispatchEvent(new h.window.Event('focus'));
 await until(()=>h.document.querySelector('.cart-panel .cart-total strong').textContent==='￥300');
 assert.strictEqual(h.document.querySelector('#order-note'),input);assert.equal(input.value,'保留草稿');assert.strictEqual(h.document.activeElement,input);assert.match(h.document.querySelector('.cart-line-quote').textContent,/150/);assert.equal(h.document.querySelector('.cart-gross strong').textContent,'￥324');
});
