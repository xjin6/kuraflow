import assert from 'node:assert/strict';
import {test} from 'node:test';
import {build} from 'esbuild';
import {JSDOM} from 'jsdom';
import {setImmediate as tick} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';

const bundle=(await build({entryPoints:['src/features/orders/store-order-editor.js'],bundle:true,write:false,format:'iife',globalName:'StoreOrder',logLevel:'silent'})).outputFiles[0].text;
const cloudBundle=(await build({entryPoints:['src/app/cloud-client.js'],bundle:true,write:false,format:'iife',globalName:'StoreCloud',logLevel:'silent',plugins:[{name:'synthetic',setup(builder){builder.onResolve({filter:/business-data\.js$/},()=>({path:fileURLToPath(new URL('../../src/shared/cloud-seed.js',import.meta.url))}));}}]})).outputFiles[0].text;
const beforeCutoff=Date.parse('2026-11-02T03:59:59+09:00');
function fixture(t,{update,cancel}={}) {
  const dom=new JSDOM('<div id="overlay-root"></div>',{url:'https://store-edit.test',runScripts:'outside-only'}),w=dom.window;t.after(()=>w.close());w.eval(bundle);
  let time=beforeCutoff,renders=0;
  const products=[{id:'p1',name:'原有商品',unit:'袋',spec:'一袋'},{id:'p2',name:'移除商品',unit:'箱'},{id:'p3',name:'<script>新商品</script>',unit:'KG'}];
  const order={id:'order-a',storeId:'s1',deliveryDate:'2026-11-02',editVersion:0,stage:'pending',note:'原备注',items:[{productId:'p1',productName:'原有商品',unit:'袋',qty:2,price:100,taxBasis:'exclusive',taxRate:.08},{productId:'p2',productName:'移除商品',unit:'箱',qty:1,price:200,taxBasis:'exclusive',taxRate:.08}]};
  const calls=[],model={state:{orders:[order]},getProduct:id=>products.find(p=>p.id===id),getOrderableProducts:()=>products,getQuotedSaleUnits:(store,id)=>id==='p1'?[{unit:'袋'},{unit:'箱'}]:[{unit:products.find(p=>p.id===id)?.unit}],getUnitFactor:()=>1,getUnitQuote:()=>({price:999,taxBasis:'exclusive',taxRate:.08}),updateStoreOrder:async(...args)=>{calls.push({type:'update',args:JSON.parse(JSON.stringify(args))});return update?.(...args);},cancelStoreOrder:async(...args)=>{calls.push({type:'cancel',args:JSON.parse(JSON.stringify(args))});return cancel?.(...args);}};
  const ui={role:'client'},escape=value=>String(value??'').replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'}[c]));
  const context={model,ui,now:()=>time,activeStore:()=>({id:'s1'}),draftScope:'tenant:person:store',escape,money:n=>'¥'+n,button:(name,action,kind,extra='')=>`<button data-action="${action}" ${extra}>${name}</button>`,modal:(title,body,footer,id)=>{w.document.getElementById('overlay-root').innerHTML=`<section class="modal"><h2>${title}</h2><form id="${id}">${body}<footer>${footer}</footer></form></section>`;},closeOverlay:()=>w.document.getElementById('overlay-root').replaceChildren(),render:()=>renders++,toast(){}};
  let api=w.StoreOrder.createStoreOrderEditor(context);
  const action=async(name,extra={})=>{const el=w.document.querySelector(`[data-action="${name}"]`)||{dataset:extra};await api.handleAction(name,el);};
  const input=(selector,value)=>{const el=w.document.querySelector(selector);el.value=value;api.handleInput(el);return el;};
  return {w,document:w.document,model,ui,order,calls,action,input,api,setTime:value=>time=value,renders:()=>renders,remount:()=>api=w.StoreOrder.createStoreOrderEditor(context)};
}

test('store edit controls remain available during packing and after cutoff until delivery starts',t=>{
  const h=fixture(t);
  assert.match(h.api.actions(h.order),/修改订单/);
  h.setTime(Date.parse('2026-11-02T04:00:00+09:00'));assert.match(h.api.actions(h.order),/data-action="store-order-edit"/);
  h.order.stage='packing';h.order.items[0].packedQty=1;assert.match(h.api.actions(h.order),/data-action="store-order-cancel"/);
  h.order.stage='ready';assert.match(h.api.actions(h.order),/data-action="store-order-edit"/);
  h.order.stage='delivering';assert.doesNotMatch(h.api.actions(h.order),/data-action="store-order-edit"/);
  h.ui.role='admin';assert.equal(h.api.actions(h.order),'');
});

test('editing adds/removes products and quantities, preserves draft nodes and writes only after final confirmation',async t=>{
  const h=fixture(t);await h.action('store-order-edit',{id:h.order.id});
  const qty=h.input('[data-store-order-qty="p1"]','3');qty.focus();h.input('#store-order-edit-note','中文组合输入');
  assert.equal(h.document.querySelector('[data-store-order-qty="p1"]'),qty);assert.equal(h.document.activeElement,qty);
  await h.api.handleAction('store-order-remove',{dataset:{id:'p2'}});
  h.document.querySelector('#store-order-add-product').value='p3';await h.action('store-order-add');h.input('[data-store-order-qty="p3"]','1.25');
  await h.api.handleSubmit(h.document.getElementById('store-order-editor'));
  assert.equal(h.calls.length,0);assert.match(h.document.querySelector('.store-order-review').textContent,/2 袋 → 3 袋/);assert.match(h.document.querySelector('.store-order-review').textContent,/¥100/);assert.equal(h.document.querySelector('script'),null);
  await h.action('store-order-confirm');
  assert.equal(h.calls.length,1);const [id,changes,version,quotes,requestId]=h.calls[0].args;
  assert.equal(id,'order-a');assert.equal(version,0);assert.deepEqual(changes.quantities,{p1:3,p3:1.25});assert.equal(changes.note,'中文组合输入');assert.deepEqual(Object.keys(quotes),['p3']);assert.equal(quotes.p3.price,999);assert.match(requestId,/^[a-f0-9-]{36}$/);assert.equal(h.renders(),1);
});

test('empty edits are refused and cancellation requires a separate explicit confirmation',async t=>{
  let release;
  const h=fixture(t,{cancel:()=>new Promise(resolve=>release=resolve)});await h.action('store-order-edit',{id:h.order.id});
  await h.api.handleAction('store-order-remove',{dataset:{id:'p1'}});await h.api.handleAction('store-order-remove',{dataset:{id:'p2'}});
  await h.api.handleSubmit(h.document.getElementById('store-order-editor'));assert.match(h.document.querySelector('[role="alert"]').textContent,/至少保留/);assert.equal(h.calls.length,0);
  await h.action('store-order-cancel',{id:h.order.id});assert.equal(h.calls.length,0);
  const saving=h.action('store-order-confirm');await tick();assert.equal(h.calls.length,1);assert.equal(h.document.querySelector('[data-action="store-order-confirm"]').disabled,true);
  await h.action('store-order-confirm');assert.equal(h.calls.length,1);release();await saving;
  assert.equal(h.calls[0].type,'cancel');assert.deepEqual(h.calls[0].args.slice(0,2),['order-a',0]);
});

test('uncertain saves persist the exact payload and request ID across remount and crossing cutoff',async t=>{
  let attempts=0;
  const h=fixture(t,{update:()=>{if(++attempts===1)throw new TypeError('connection lost');}});await h.action('store-order-edit',{id:h.order.id});
  h.input('[data-store-order-qty="p1"]','4');await h.api.handleSubmit(h.document.getElementById('store-order-editor'));await h.action('store-order-confirm');
  assert.match(h.document.querySelector('[role="alert"]').textContent,/保存结果尚未确认/);
  h.document.querySelector('#overlay-root').replaceChildren();h.setTime(Date.parse('2026-11-02T04:01:00+09:00'));h.remount();
  await h.action('store-order-edit',{id:h.order.id});assert.equal(h.document.querySelector('[data-store-order-qty]'),null);await h.action('store-order-confirm');
  assert.equal(h.calls.length,2);assert.deepEqual(h.calls[1],h.calls[0]);
});

test('version conflicts retain requested quantities and require fresh review against the latest order',async t=>{
  let attempts=0;
  const h=fixture(t,{update:()=>{if(++attempts===1){h.order.editVersion=1;h.order.items[0].qty=10;throw Object.assign(new Error('资料已更新'),{status:409});}}});await h.action('store-order-edit',{id:h.order.id});h.input('[data-store-order-qty="p1"]','3');
  await h.api.handleSubmit(h.document.getElementById('store-order-editor'));await h.action('store-order-confirm');
  assert.match(h.document.querySelector('[role="alert"]').textContent,/草稿已保留/);await h.action('store-order-back');assert.equal(h.document.querySelector('[data-store-order-qty="p1"]').value,'3');
  await h.api.handleSubmit(h.document.getElementById('store-order-editor'));assert.match(h.document.querySelector('.store-order-review').textContent,/10 袋 → 3 袋/);await h.action('store-order-confirm');
  assert.equal(h.calls[1].args[2],1);assert.notEqual(h.calls[0].args[4],h.calls[1].args[4]);
});

test('closing mid-request preserves recovery after a fresh cancelled snapshot and uses the same command key',async t=>{
  let release,attempts=0;
  const h=fixture(t,{cancel:()=>++attempts===1?new Promise(resolve=>release=resolve):undefined});await h.action('store-order-cancel',{id:h.order.id});
  const original=h.action('store-order-confirm');await tick();
  const persisted=JSON.parse(h.w.sessionStorage.getItem(h.w.sessionStorage.key(0)));assert.equal(persisted.uncertain,true);assert.equal(persisted.busy,false);
  h.order.stage='cancelled';h.order.editVersion=1;h.setTime(Date.parse('2026-11-02T05:00:00+09:00'));h.document.querySelector('#overlay-root').replaceChildren();
  const remounted=h.remount();assert.match(remounted.actions(h.order),/核对上次操作/);await h.action('store-order-recover',{id:h.order.id});await h.action('store-order-confirm');
  assert.equal(h.calls.length,2);assert.deepEqual(h.calls[0],h.calls[1]);assert.equal(remounted.actions(h.order),'');release();await original;
});

test('a recovery rejected after delivery starts shows the server reason and clears uncertain-write recovery',async t=>{
  let attempts=0;
  const h=fixture(t,{update:()=>{if(++attempts===1)throw new TypeError('network failure');throw Object.assign(new Error('订单已开始配送，不能修改或撤销，请联系厨房。'),{status:409});}});await h.action('store-order-edit',{id:h.order.id});
  await h.api.handleSubmit(h.document.getElementById('store-order-editor'));await h.action('store-order-confirm');h.order.stage='delivering';await h.action('store-order-confirm');
  assert.match(h.document.querySelector('[role="alert"]').textContent,/订单已开始配送/);assert.match(h.document.querySelector('[role="alert"]').textContent,/草稿已保留/);assert.doesNotMatch(h.api.actions(h.order),/核对上次操作/);
});

test('cloud commands preserve displayed fulfillment versions and durable edit keys after incomplete responses',async t=>{
  const dom=new JSDOM('<div></div>',{url:'https://store-edit.test',runScripts:'outside-only'}),w=dom.window;t.after(()=>w.close());w.eval(cloudBundle);
  const state={stores:[{id:'s1',name:'合成门店'}],products:[{id:'p1',name:'商品',unit:'袋',stockUnlimited:true}],orders:[{id:'o1',storeId:'s1',deliveryDate:'2026-11-02',stage:'packing',editVersion:3,items:[{productId:'p1',unit:'袋',qty:2,price:100}]}],prices:{s1:{p1:120}},quoteMeta:{s1:{p1:{taxBasis:'unspecified',taxRate:null}}},inventory:{},storeAllocations:{},cart:{},cartUnits:{},activeStoreId:'s1'};
  const calls=[];let incomplete=false;
  w.fetch=async(path,options)=>{const body=JSON.parse(options.body);calls.push(body);return {ok:true,status:200,json:async()=>incomplete?{state,revision:2}:{result:{id:'o1'},state,revision:2}};};
  const admin=w.StoreCloud.createCloudModel({principal:{role:'admin',tenantId:'tenant',userId:'admin'},state,revision:1});
  await admin.setPackLineDone('o1','p1',true,1);assert.deepEqual(calls[0].args,['o1','p1',true]);assert.equal(calls[0].expectedOrderVersion,1);
  await admin.setStage('o1','ready');assert.equal(calls[1].expectedOrderVersion,3);
  await admin.setPackingShortage('o1','p1',true,7,2);assert.deepEqual(calls[2].args,['o1','p1',true,7]);assert.equal(calls[2].expectedOrderVersion,2);
  const session={principal:{role:'store',tenantId:'tenant',userId:'person',storeId:'s1'},state,revision:2},requestId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',changes={quantities:{p1:4},units:{p1:'袋'},note:'备注'};
  const store=w.StoreCloud.createCloudModel(session);incomplete=true;await assert.rejects(store.updateStoreOrder('o1',changes,3,{},requestId),/未完整接收/);const first=calls.at(-1);
  incomplete=false;const reloaded=w.StoreCloud.createCloudModel(session);await reloaded.updateStoreOrder('o1',changes,3,{},requestId);assert.deepEqual(calls.at(-1),first);assert.equal(calls.at(-1).idempotencyKey,requestId);
});
