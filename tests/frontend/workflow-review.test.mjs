import assert from 'node:assert/strict';
import {test} from 'node:test';
import {setImmediate as tick} from 'node:timers/promises';
import {build} from 'esbuild';
import {JSDOM,VirtualConsole} from 'jsdom';
import {projectRoot} from '../../scripts/lib/project-paths.mjs';

const bundle=(await build({absWorkingDir:projectRoot,entryPoints:['src/app/app.js'],bundle:true,write:false,format:'iife',target:'es2022',logLevel:'silent',plugins:[{name:'synthetic-workflow-seed',setup(builder){builder.onResolve({filter:/business-data\.js$/},()=>({path:projectRoot+'/src/shared/cloud-seed.js'}));}}]})).outputFiles[0].text;
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
const reply=(data,status=200)=>({ok:status>=200&&status<300,status,json:async()=>data});
const line=(overrides={})=>({productId:'product-a',productName:'测试牛骨',unit:'袋',spec:'1KG',qty:6,price:100,taxBasis:'exclusive',taxRate:.08,packedQty:0,packingConfirmed:false,packingVersion:2,...overrides});
const order=(id,overrides={})=>({id,storeId:'store-a',deliveryDate:'2026-11-20',submittedAt:'2026-11-19T13:00:00Z',stage:'packing',editVersion:3,items:[line()],shipping:0,shippingTax:0,...overrides});
const snapshot=orders=>({version:2,products:[{id:'product-a',name:'测试牛骨',unit:'袋',spec:'1KG',category:'冷冻品',stockUnlimited:true}],stores:[{id:'store-a',name:'测试门店 A',address:'测试地址 A'},{id:'store-b',name:'测试门店 B',address:'测试地址 B'}],orders,documents:[],prices:{},quoteMeta:{},unitQuotes:{},inventory:{},storeAllocations:{},reminders:[],manualTasks:[],priceHistory:[],materialSummary:{},settings:{companyName:'合成测试厨房',currency:'JPY',language:'zh-CN'},cart:{},cartUnits:{},activeStoreId:'store-a'});
async function until(condition,message='UI did not settle'){for(let i=0;i<100;i++){if(condition())return;await tick();}assert.fail(message);}
async function fixture(t,{orders=[order('order-a')],route='?page=orders&order=order-a',command}={}){
 const errors=[],calls=[],vc=new VirtualConsole();vc.on('jsdomError',error=>errors.push(error));
 const dom=new JSDOM('<div id="app"></div><div id="overlay-root"></div><div id="toast-container"></div>',{url:'https://workflow.example.test/'+route,runScripts:'outside-only',pretendToBeVisual:true,virtualConsole:vc});
 const {window:w}=dom,state=snapshot(orders),principal={userId:'synthetic-owner',role:'admin',accountRole:'owner',tenantId:'synthetic-tenant',displayName:'合成负责人'};
 w.CSS={escape:value=>String(value).replace(/[^a-zA-Z0-9_-]/g,character=>'\\'+character)};w.Date.now=()=>Date.parse('2026-11-20T10:00:00+09:00');w.matchMedia=()=>({matches:true,addEventListener(){},removeEventListener(){}});w.ResizeObserver=class{observe(){}disconnect(){}};w.scrollTo=()=>{};w.HTMLElement.prototype.scrollIntoView=()=>{};w.__KURAFLOW_FLOW_ENABLED__=false;w.__KURAFLOW_UI_FEATURES__={notificationsEnabled:false};w.__KURAFLOW_SESSION__={principal,state:structuredClone(state),revision:1};
 w.fetch=async(path,options={})=>{const route=String(path),body=options.body?JSON.parse(options.body):undefined;calls.push({path:route,body});if(route==='/api/commands')return command?command(body,state):reply({state,revision:2,result:{}});if(route==='/api/state')return reply({state,principal,revision:1});if(route==='/api/flow/status')return reply({enabled:false,managed:true,connected:false});if(route.startsWith('/api/notifications'))return reply({items:[],unreadCount:0,hasMore:false});if(route==='/api/document-profile')return reply({issuer:{},version:0});throw new Error('Unexpected request '+route);};
 w.eval(bundle);await until(()=>w.document.querySelector('.sidebar-profile'));
 t.after(()=>{w.close();assert.deepEqual(errors,[]);});
 const click=selector=>{const node=w.document.querySelector(selector);assert.ok(node,selector);node.click();return node;};
 return {w,d:w.document,state,calls,click};
}

test('packing feedback stays pending before a receipt, prevents duplicate writes and preserves focus and row',async t=>{
 const wait=deferred();const h=await fixture(t,{command:async(body,state)=>{await wait.promise;const saved=state.orders[0];saved.items[0].packedQty=6;saved.items[0].packingConfirmed=true;return reply({state,revision:2,result:saved});}});
 const row=h.d.querySelector('[data-packing-product]'),check=row.querySelector('[data-action="pack-line"]');check.focus();check.click();await until(()=>h.calls.some(call=>call.path==='/api/commands'));
 assert.equal(row.getAttribute('aria-busy'),'true');assert.equal(check.getAttribute('aria-checked'),'false');assert.match(row.textContent,/处理中/);check.click();assert.equal(h.calls.filter(call=>call.path==='/api/commands').length,1);
 wait.resolve();await until(()=>check.getAttribute('aria-checked')==='true');assert.equal(h.d.querySelector('[data-packing-product]'),row);assert.equal(h.d.activeElement,check);assert.match(row.textContent,/已保存/);
});

test('packing failure leaves the row unchecked and available for retry',async t=>{
 const h=await fixture(t,{command:async()=>reply({error:'测试保存失败',code:'TEST_FAILURE'},400)});h.click('[data-action="pack-line"]');await until(()=>h.d.querySelector('.toast.error'));
 const check=h.d.querySelector('[data-action="pack-line"]');assert.equal(check.getAttribute('aria-checked'),'false');assert.equal(check.disabled,false);assert.match(h.d.querySelector('.packing-required').textContent,/保存失败/);assert.equal(h.d.querySelector('.order-detail-page').dataset.order,'order-a');
});

test('completing packing offers the next same-day original only after success, without automatic navigation',async t=>{
 const wait=deferred(),orders=[order('order-a',{items:[line({packedQty:6,packingConfirmed:true})]}),order('order-b',{storeId:'store-b',submittedAt:'2026-11-19T14:00:00Z'}),order('other-day',{deliveryDate:'2026-11-21',submittedAt:'2026-11-18T00:00:00Z'})];
 const h=await fixture(t,{orders,command:async(body,state)=>{await wait.promise;state.orders[0].stage='ready';return reply({state,revision:2,result:state.orders[0]});}});
 h.click('[data-action="stage"][data-stage="ready"]');await until(()=>h.calls.some(call=>call.path==='/api/commands'));assert.equal(h.d.querySelector('.order-action-buttons [data-action="order-detail"]'),null);assert.match(h.d.querySelector('.order-action-buttons').textContent,/处理中/);
 wait.resolve();await until(()=>h.d.querySelector('.order-action-buttons [data-action="order-detail"]'));const next=h.d.querySelector('.order-action-buttons [data-action="order-detail"]');assert.equal(next.dataset.id,'order-b');assert.match(next.textContent,/测试门店 B/);assert.equal(h.d.querySelector('.order-detail-page').dataset.order,'order-a');next.click();await until(()=>h.d.querySelector('.order-detail-page').dataset.order==='order-b');assert.equal(h.calls.filter(call=>call.path==='/api/commands').length,1);
});

test('partial shortage uses the independent structured action and preserves free-text remarks',async t=>{
 const wait=deferred();const h=await fixture(t,{command:async(body,state)=>{assert.equal(body.type,'setPackingShortfall');assert.deepEqual(body.args,['order-a','product-a',2,2]);assert.equal(body.expectedOrderVersion,3);await wait.promise;const saved=state.orders[0];saved.editVersion=4;saved.items[0].shortageQty=2;saved.items[0].packedQty=0;saved.items[0].packingConfirmed=false;saved.items[0].packingVersion=3;return reply({state,revision:2,result:saved});}});
 h.click('[data-action="packing-note"]');await until(()=>h.d.getElementById('packing-shortfall'));const feedback=h.d.querySelector('[data-shortfall-feedback]');assert.match(feedback.textContent,/当前生效：缺 0，本次配送 6 袋/);assert.match(h.d.querySelector('#packing-note-form .modal-intro').textContent,/原订购 6/);const note=h.d.getElementById('packing-note');note.value='普通备注缺2袋';assert.equal(h.calls.filter(call=>call.path==='/api/commands').length,0);const input=h.d.getElementById('packing-shortfall');input.value='2';await new Promise(resolve=>h.w.requestAnimationFrame(resolve));input.focus();h.click('[data-action="packing-shortfall"]');await until(()=>h.calls.some(call=>call.path==='/api/commands'));assert.equal(feedback.getAttribute('role'),'status');assert.match(feedback.textContent,/处理中/);wait.resolve();await until(()=>h.state.orders[0].items[0].shortageQty===2);await tick();assert.equal(h.d.getElementById('packing-note').value,'普通备注缺2袋');assert.equal(h.d.getElementById('packing-note-form').dataset.orderEditVersion,'4');assert.equal(h.d.querySelector('.order-detail-page').dataset.orderEditVersion,'4');
 assert.match(h.d.querySelector('.packing-required').textContent,/4/);assert.equal(h.state.orders[0].items[0].qty,6);assert.equal(h.state.orders[0].items[0].packingNote,undefined);assert.equal(h.calls.filter(call=>call.path==='/api/commands').length,1);assert.equal(h.d.querySelector('[data-shortfall-feedback]'),feedback);assert.match(feedback.textContent,/已保存：缺 2，本次配送 4 袋/);assert.equal(h.d.activeElement,input);
 input.value='7';h.click('[data-action="packing-shortfall"]');await until(()=>feedback.getAttribute('role')==='alert');assert.match(feedback.textContent,/介于 0 与订购数量之间/);assert.equal(h.calls.filter(call=>call.path==='/api/commands').length,1);assert.equal(note.value,'普通备注缺2袋');
});

test('delivery confirmation removes name entry, retains explicit receipt and sends version',async t=>{
 const h=await fixture(t,{orders:[order('order-a',{stage:'delivering',receivedBy:'历史签收姓名'})],command:async(body,state)=>{assert.equal(body.type,'confirmDelivery');assert.deepEqual(body.args,['order-a','']);assert.equal(body.expectedOrderVersion,3);state.orders[0].stage='delivered';state.orders[0].deliveredAt='2026-11-20T02:00:00Z';return reply({state,revision:2,result:state.orders[0]});}});
 h.click('[data-action="confirm-delivery"]');await until(()=>h.d.getElementById('delivery-form'));const form=h.d.getElementById('delivery-form');assert.equal(form.querySelector('[name="receivedBy"]'),null);assert.equal(form.querySelector('[name="received"]').required,true);form.querySelector('[name="received"]').checked=true;form.dispatchEvent(new h.w.Event('submit',{bubbles:true,cancelable:true}));await until(()=>!h.d.getElementById('delivery-form'));assert.match(h.d.querySelector('.order-delivery-receipt').textContent,/历史签收姓名/);
});

test('management cancellation requires a second confirmation and preserves an assisted order after the saved receipt',async t=>{
 const wait=deferred(),original=order('order-a',{stage:'ready',note:'原配送备注',documentNote:'客户公开备注',entrySource:{kind:'assisted',sourceText:'合成误建样本',documentTemplate:'general'}}),savedOriginal=structuredClone(original);
 const h=await fixture(t,{orders:[original],command:async(body,state)=>{assert.equal(body.type,'cancelStoreOrder');assert.deepEqual(body.args,['order-a',3]);await wait.promise;state.orders[0].stage='cancelled';state.orders[0].cancelledAt='2026-11-20T02:00:00Z';state.orders[0].editVersion=4;return reply({state,revision:2,result:state.orders[0]});}});
 h.click('[data-action="admin-cancel-order"]');await until(()=>h.d.getElementById('admin-cancel-order-form'));let form=h.d.getElementById('admin-cancel-order-form');assert.match(form.textContent,/测试门店 A.*order-a.*释放有效库存占用和门店额度/s);assert.match(form.textContent,/保留订单历史/);assert.equal(h.calls.filter(call=>call.path==='/api/commands').length,0);
 form.querySelector('[data-action="close"]').click();await until(()=>!h.d.getElementById('admin-cancel-order-form'));assert.equal(h.state.orders[0].stage,'ready');
 h.click('[data-action="admin-cancel-order"]');await until(()=>h.d.getElementById('admin-cancel-order-form'));form=h.d.getElementById('admin-cancel-order-form');form.dispatchEvent(new h.w.Event('submit',{bubbles:true,cancelable:true}));await until(()=>h.calls.some(call=>call.path==='/api/commands'));
 assert.equal(form.querySelector('[type="submit"]').disabled,true);assert.match(form.textContent,/处理中/);form.dispatchEvent(new h.w.Event('submit',{bubbles:true,cancelable:true}));await tick();assert.equal(h.calls.filter(call=>call.path==='/api/commands').length,1);assert.equal(h.state.orders[0].stage,'ready');
 wait.resolve();await until(()=>h.d.querySelector('[data-cancelled-order="order-a"]'));assert.equal(h.state.orders.length,1);assert.deepEqual(h.state.orders[0].items,savedOriginal.items);assert.deepEqual(h.state.orders[0].entrySource,savedOriginal.entrySource);assert.equal(h.state.orders[0].note,savedOriginal.note);assert.equal(h.state.orders[0].documentNote,savedOriginal.documentNote);
 assert.match(h.d.querySelector('[data-cancelled-order="order-a"]').textContent,/测试牛骨.*6.*已撤销，不计入配送和结算/s);assert.match(h.d.querySelector('.toast.success').textContent,/原始记录已保留/);assert.equal(h.d.querySelector('[data-action="admin-cancel-order"]'),null);
});

test('failed management cancellation retains its confirmation and the original business status',async t=>{
 const h=await fixture(t,{command:async()=>reply({error:'测试撤销失败',code:'TEST_FAILURE'},400)});h.click('[data-action="admin-cancel-order"]');await until(()=>h.d.getElementById('admin-cancel-order-form'));
 const form=h.d.getElementById('admin-cancel-order-form');form.dispatchEvent(new h.w.Event('submit',{bubbles:true,cancelable:true}));await until(()=>h.d.querySelector('.toast.error'));
 assert.equal(h.d.getElementById('admin-cancel-order-form'),form);assert.match(form.querySelector('[data-cancel-feedback]').textContent,/保存失败/);assert.equal(form.querySelector('[type="submit"]').disabled,false);assert.equal(h.state.orders[0].stage,'packing');assert.equal(h.state.orders[0].items[0].qty,6);assert.equal(h.d.querySelector('[data-cancelled-order]'),null);
});

test('management cancellation is available only before departure, including ready orders',async t=>{
 for(const stage of ['pending','packing','ready','delivering','delivered','cancelled']){
  const h=await fixture(t,{orders:[order('order-a',{stage})]});assert.equal(Boolean(h.d.querySelector('[data-action="admin-cancel-order"]')),['pending','packing','ready'].includes(stage),stage);
 }
});
