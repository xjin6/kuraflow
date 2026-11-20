import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {JSDOM} from 'jsdom';
import {createQuantityLedger,adjustQuantityLedger,redeemQuantityLedger} from '../../src/shared/preorder-ledger.js';
const bundle=(await build({entryPoints:['src/features/stores/preorder-ui.js'],bundle:true,write:false,format:'iife',globalName:'Preorder',logLevel:'silent'})).outputFiles[0].text;
const key='kuraflow-preorder-pending:'+JSON.stringify(['t1','u1']);
const meta=id=>({id:'ledger-1',eventId:id,actorId:'u1',at:'2026-11-20T01:00:00Z'});
const savedLedger=()=>createQuantityLedger({storeId:'s1',productId:'p1',productName:'预购牛骨',unit:'件',perBase:1,totalQty:100,reason:''},meta('create'));
const order=id=>({id,storeId:'s1',stage:'delivered',isDemo:false,deliveryDate:'2026-11-20',items:[{productId:'p1',productName:'历史牛骨',unit:'件',qty:2,perBase:1,baseQty:2}]});
async function setup(t,{ledgers=[],orders=[],role='admin',historyOrders=[],historyWait=null,historyError='',failOnce=false,pending=null,receipts=new Map()}={}){
 const dom=new JSDOM('<div id="overlay"></div>',{url:'https://local.test',runScripts:'outside-only'});t.after(()=>dom.window.close());const w=dom.window,calls=[],ui={role};if(pending)w.sessionStorage.setItem(key,JSON.stringify(pending));w.eval(bundle);
 const state={products:[{id:'p1',name:'预购牛骨',unit:'件',saleUnits:[{unit:'件',perBase:1},{unit:'箱',perBase:.1}]}],orders:structuredClone(orders),preorderLedgers:structuredClone(ledgers),inventory:{p1:50}};
 const model={state,reportHistoryReady:false,reportHistoryError:'',getStore:id=>['s1','s2'].includes(id)?{id,name:id==='s1'?'测试门店':'另一门店'}:null,getProduct:id=>state.products.find(row=>row.id===id),getSaleUnits:id=>state.products.find(row=>row.id===id)?.saleUnits||[],loadReportHistory:async()=>{calls.push(['history']);if(historyWait)await historyWait;if(historyError){model.reportHistoryError=historyError;return;}state.orders.push(...historyOrders);model.reportHistoryReady=true;}};
 const invoke=(method,args,requestId)=>{calls.push([method,args,requestId]);if(receipts.has(requestId))return receipts.get(requestId);let result;
   if(method==='createPreorderLedger'){const value=args[0],product=model.getProduct(value.productId),unit=model.getSaleUnits(product.id).find(row=>row.unit===value.unit);result=createQuantityLedger({...value,productName:product.name,perBase:unit.perBase},meta('event-'+calls.length),state.preorderLedgers);state.preorderLedgers.push(result);}
   else{const ledger=state.preorderLedgers.find(row=>row.id===args[0]);result=method==='adjustPreorderLedger'?adjustQuantityLedger(ledger,args[1],args[2],meta('event-'+calls.length)):redeemQuantityLedger(ledger,state.orders.find(row=>row.id===args[1].orderId),args[1].lineIndex,args[2],meta('event-'+calls.length),state.preorderLedgers);state.preorderLedgers[state.preorderLedgers.indexOf(ledger)]=result;}
   receipts.set(requestId,result);if(failOnce){failOnce=false;throw new Error('网络连接中断，请检查网络后重试。');}return result;
 };
 model.createPreorderLedger=async(value,id)=>invoke('createPreorderLedger',[value],id);model.adjustPreorderLedger=async(id,change,version,requestId)=>invoke('adjustPreorderLedger',[id,change,version],requestId);model.redeemPreorderLedger=async(id,selection,version,requestId)=>invoke('redeemPreorderLedger',[id,selection,version],requestId);
 const esc=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));const button=(label,action,type,extra='')=>`<button data-action="${action}" ${extra}>${label}</button>`;
 const api=w.Preorder.createPreorderUI({model,ui,principal:{tenantId:'t1',userId:'u1'},escape:esc,button,modal:(title,body,footer)=>w.document.querySelector('#overlay').innerHTML=`<h2>${title}</h2>${body}<footer>${footer}</footer>`,closeOverlay:()=>w.document.querySelector('#overlay').innerHTML=''});
 const field=async(name,value)=>{const el=w.document.querySelector(`[data-preorder-field="${name}"]`);assert.ok(el,name);el.value=value;if(el.tagName==='SELECT')await api.handleChange(el);else api.handleInput(el);};
 return {w,api,model,calls,field,receipts};
}
const open=h=>h.api.handleAction('preorder-open',{dataset:{store:'s1'}});
const detail=h=>h.api.handleAction('preorder-detail',{dataset:{id:'ledger-1'}});

test('new preorder quantity requires explicit entry and preserves amounts and stock outside the ledger',async t=>{
 const h=await setup(t);await open(h);assert.equal(h.calls[0][0],'history');await h.api.handleAction('preorder-new',{});await h.field('productId','p1');await h.field('unit','件');await h.field('totalQty','100');await h.field('reason','本次承诺 <script>');
 assert.equal(h.calls.filter(row=>row[0]==='createPreorderLedger').length,0);await h.api.handleAction('preorder-create-save',{});
 const write=h.calls.find(row=>row[0]==='createPreorderLedger');assert.equal(write[1][0].totalQty,100);assert.equal(write[1][0].perBase,undefined);assert.ok(write[2]);assert.equal(h.model.state.preorderLedgers[0].totalQty,100);assert.equal(h.model.state.inventory.p1,50);assert.equal(h.model.state.orders.length,0);assert.equal(h.w.document.querySelector('#overlay script'),null);assert.match(h.w.document.body.textContent,/预购数量已保存/);
});
test('delivered-line selection comes from complete history and passes IDs rather than a client-computed quantity',async t=>{
 const h=await setup(t,{ledgers:[savedLedger()],orders:Array.from({length:100},(_,index)=>({...order('recent-'+index),items:[{productId:'other',qty:1,unit:'件'}]})),historyOrders:[order('historical-101')]});await open(h);await detail(h);await h.api.handleAction('preorder-redeem',{});
 const selection=JSON.stringify(['historical-101',0]);assert.ok([...h.w.document.querySelector('select').options].some(option=>option.value===selection));await h.field('selection',selection);assert.match(h.w.document.body.textContent,/登记后剩余98/);await h.api.handleAction('preorder-redeem-save',{});
 const call=h.calls.find(row=>row[0]==='redeemPreorderLedger');assert.deepEqual(JSON.parse(JSON.stringify(call[1][1])),{orderId:'historical-101',lineIndex:0});assert.equal(call[1][2],1);assert.equal(h.model.state.preorderLedgers[0].events.at(-1).quantity,2);assert.equal(h.model.state.inventory.p1,50);
 await h.api.handleAction('preorder-redeem',{});const used=[...h.w.document.querySelector('select').options].find(option=>option.value===selection);assert.equal(used.disabled,true);assert.match(used.textContent,/已登记领用/);
});
test('invalid adjustments and missing reasons never call the write command',async t=>{
 const h=await setup(t,{ledgers:[savedLedger()]});await open(h);await detail(h);await h.api.handleAction('preorder-adjust',{});await h.field('quantity','-101');await h.field('reason','取消');await h.api.handleAction('preorder-adjust-save',{});assert.match(h.w.document.body.textContent,/不能小于零/);
 await h.field('quantity','2');await h.field('reason','');await h.api.handleAction('preorder-adjust-save',{});assert.match(h.w.document.body.textContent,/填写数量调整原因/);assert.equal(h.calls.some(row=>row[0]==='adjustPreorderLedger'),false);
 await h.field('reason','退回2件，已核实');await h.api.handleAction('preorder-adjust-save',{});assert.equal(h.model.state.preorderLedgers[0].version,2);assert.match(h.w.document.body.textContent,/退回2件/);
});
test('a lost response persists the exact request and reconstruction retries without double adjustment',async t=>{
 const h=await setup(t,{ledgers:[savedLedger()],failOnce:true});await open(h);await detail(h);await h.api.handleAction('preorder-adjust',{});await h.field('quantity','5');await h.field('reason','追加承诺');await h.api.handleAction('preorder-adjust-save',{});
 const pending=JSON.parse(h.w.sessionStorage.getItem(key));assert.equal(pending.method,'adjustPreorderLedger');assert.equal(h.model.state.preorderLedgers[0].version,2);assert.ok(h.w.document.querySelector('[data-action="preorder-retry"]'));assert.ok(h.w.document.querySelector('fieldset[disabled]'));
 const restored=await setup(t,{ledgers:h.model.state.preorderLedgers,pending,receipts:h.receipts});await open(restored);await restored.api.handleAction('preorder-retry',{});const retry=restored.calls.find(row=>row[0]==='adjustPreorderLedger');assert.equal(retry[2],pending.requestId);assert.equal(restored.model.state.preorderLedgers[0].version,2);assert.equal(restored.model.state.preorderLedgers[0].events.length,2);assert.equal(restored.w.sessionStorage.getItem(key),null);
});
test('incomplete history blocks registration and closing during a load does not reopen the modal',async t=>{
 const h=await setup(t,{ledgers:[savedLedger()],historyError:'历史加载失败'});await open(h);await detail(h);await h.api.handleAction('preorder-redeem',{});assert.match(h.w.document.body.textContent,/历史加载失败/);assert.equal(h.w.document.querySelector('[data-action="preorder-redeem-save"]').disabled,true);
 let finish;const waiting=await setup(t,{historyWait:new Promise(resolve=>finish=resolve)});const opening=open(waiting);waiting.w.document.querySelector('#overlay').innerHTML='';finish();await opening;assert.equal(waiting.w.document.querySelector('#overlay').innerHTML,'');
});
test('store portal cannot open management quantity ledgers',async t=>{
 const h=await setup(t,{role:'client',ledgers:[savedLedger()]});await open(h);assert.equal(h.w.document.querySelector('#overlay').innerHTML,'');assert.equal(h.calls.length,0);
});
