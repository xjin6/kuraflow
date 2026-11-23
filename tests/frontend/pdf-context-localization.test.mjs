import assert from 'node:assert/strict';
import {test} from 'node:test';
import {setImmediate as tick} from 'node:timers/promises';
import {build} from 'esbuild';
import {JSDOM,VirtualConsole} from 'jsdom';
import {projectRoot} from '../../scripts/lib/project-paths.mjs';

const bundle=(await build({stdin:{contents:"import './src/app/app.js'; export {showPDFPreview} from './src/ui/pdf-preview.js'; export {setLanguage} from './src/i18n/index.js';",resolveDir:projectRoot},bundle:true,write:false,format:'iife',globalName:'ContextReview',logLevel:'silent',plugins:[{name:'synthetic-context-seed',setup(builder){builder.onResolve({filter:/business-data\.js$/},()=>({path:projectRoot+'/src/shared/cloud-seed.js'}));}}]})).outputFiles[0].text;
const reply=value=>({ok:true,status:200,json:async()=>value});
async function until(condition){for(let i=0;i<100;i++){if(condition())return;await tick();}assert.fail('UI did not settle');}
async function fixture(t,{empty=false,unpriced=false}={}){
 const errors=[],vc=new VirtualConsole();vc.on('jsdomError',error=>errors.push(error.message));
 const dom=new JSDOM('<div id="app"></div><div id="overlay-root"></div><div id="toast-container"></div>',{url:'https://synthetic-context.test/?page=documents&store=s1&month=2026-11',runScripts:'outside-only',pretendToBeVisual:true,virtualConsole:vc}),w=dom.window,d=w.document;
 const order={id:'synthetic-order',storeId:'s1',deliveryDate:'2026-11-20',submittedAt:'2026-11-19T13:00:00Z',stage:'delivered',editVersion:1,items:[{productId:'p1',productName:'Synthetic product',unit:'箱',qty:2,price:unpriced?null:100,taxBasis:'exclusive',taxRate:.08,packedQty:2,packingConfirmed:true}],shipping:0,shippingTax:0};
 const state={version:2,products:[{id:'p1',name:'Synthetic product',unit:'箱',category:'冷冻品',stockUnlimited:true}],stores:[{id:'s1',name:'Synthetic store',address:'Synthetic address'}],orders:empty?[]:[order],documents:[],prices:{s1:{p1:100}},quoteMeta:{s1:{p1:{taxBasis:'exclusive',taxRate:.08}}},unitQuotes:{},inventory:{},storeAllocations:{},reminders:[],manualTasks:[],priceHistory:[],materialSummary:{},settings:{companyName:'Synthetic kitchen',currency:'JPY',language:'zh-CN'},cart:{},cartUnits:{},activeStoreId:'s1'};
 const principal={userId:'synthetic-owner',role:'admin',accountRole:'owner',tenantId:'synthetic-tenant',displayName:'Synthetic owner'};
 w.CSS={escape:String};w.matchMedia=()=>({matches:false,addEventListener(){},removeEventListener(){}});w.ResizeObserver=class{observe(){}disconnect(){}};w.scrollTo=()=>{};w.HTMLElement.prototype.scrollIntoView=()=>{};w.TextEncoder=TextEncoder;w.TextDecoder=TextDecoder;w.File=File;w.Blob=Blob;
 w.__KURAFLOW_FLOW_ENABLED__=false;w.__KURAFLOW_UI_FEATURES__={notificationsEnabled:false};w.__KURAFLOW_SESSION__={principal,state:structuredClone(state),revision:1};
 w.fetch=async route=>{if(route==='/api/state')return reply({state,principal,revision:1});if(route==='/api/flow/status')return reply({enabled:false,managed:true,connected:false});if(String(route).startsWith('/api/notifications'))return reply({items:[],unreadCount:0,hasMore:false});if(route==='/api/document-profile')return reply({issuer:{},version:0});throw new Error('Unexpected request '+route);};
 w.eval(bundle);await until(()=>d.querySelector('.settlement-card'));
 t.after(()=>{w.close();assert.deepEqual(errors,[]);});return {w,d};
}

for(const method of ['close','back','escape'])test('PDF '+method+' retains the actual management settlement detail and its focus',async t=>{
 const h=await fixture(t);h.d.querySelector('[data-action="settlement-detail"]').click();await until(()=>h.d.querySelector('.settlement-detail'));await new Promise(resolve=>h.w.requestAnimationFrame(resolve));
 const modal=h.d.querySelector('#overlay-root > *'),opener=modal.querySelector('[data-action="order-pdf"]');opener.focus();
 const viewer=await h.w.ContextReview.showPDFPreview(new File(['%PDF-review'],'Synthetic store_2026-11-20.pdf',{type:'application/pdf'}),{loadPDFJS:async()=>{throw new Error('Canvas renderer is outside this history test');}});await viewer.ready;
 if(method==='back')h.w.history.back();else if(method==='escape')h.d.dispatchEvent(new h.w.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));else h.d.querySelector('[data-pdf-action="close"]').click();
 await new Promise(resolve=>setTimeout(resolve,30));assert.equal(viewer.closed,true);assert.equal(h.d.querySelector('#overlay-root > *'),modal);assert.equal(h.d.activeElement,opener);assert.ok(h.d.querySelector('.settlement-detail'));assert.equal(h.d.getElementById('settlement-store').value,'s1');assert.equal(h.d.getElementById('settlement-month').value,'2026-11');
});

test('all four settlement languages translate counts, summaries and months while retaining filter values',async t=>{
 const h=await fixture(t),counts={zh:'1 笔订单',ja:'1 件の注文',en:'1 orders',vi:'1 đơn hàng'},summaries={zh:'1 条汇总',ja:'1 件の集計',en:'1 summaries',vi:'1 bản tổng hợp'};
 for(const lang of ['en','ja','vi','zh']){
  h.w.ContextReview.setLanguage(lang,{persist:false});await tick();assert.equal(h.d.querySelector('.settlement-result-count').textContent,counts[lang]);
  assert.equal(h.d.getElementById('settlement-store').value,'s1');assert.equal(h.d.getElementById('settlement-month').value,'2026-11');
  if(lang==='en')assert.equal(h.d.querySelector('#settlement-month option[value="2026-11"]').textContent,'November 2026');
  if(lang!=='zh')assert.doesNotMatch([...h.d.querySelectorAll('.stat-foot')].map(node=>node.textContent).join(' '),/按订单保存单价|不含运费/);
  h.d.querySelector('[data-action="settlement-tab"][data-tab="monthly"]').click();await until(()=>h.d.querySelector('.settlement-result-count').textContent===summaries[lang]);
  h.d.querySelector('[data-action="settlement-tab"][data-tab="orders"]').click();await until(()=>h.d.querySelector('.settlement-result-count').textContent===counts[lang]);
 }
});

test('unpriced and empty settlement states use translated system messages without altering business names',async t=>{
 for(const variant of [{unpriced:true},{empty:true}]){
  const h=await fixture(t,variant);h.w.ContextReview.setLanguage('en',{persist:false});await tick();
  assert.doesNotMatch(h.d.querySelector('.settlement-card').textContent,/暂无订单|此门店在所选月份暂无订单|选择其他月份或门店查看|笔订单/);
  assert.doesNotMatch([...h.d.querySelectorAll('.stat-foot')].map(node=>node.textContent).join(' '),/项单价待确认/);
  assert.match(h.d.querySelector('.settlement-store-context').textContent,/Synthetic store/);
 }
});
