import {test} from 'node:test';import assert from 'node:assert/strict';import {build} from 'esbuild';import {JSDOM} from 'jsdom';
const bundle=(await build({entryPoints:['src/features/orders/dispatch-ui.js'],bundle:true,write:false,format:'iife',globalName:'Dispatch',logLevel:'silent'})).outputFiles[0].text;
const catalogue=[{id:'p1',name:'牛骨 <script>x</script>',spec:'15kg/箱',units:[{unit:'KG',perBase:1,price:200,taxBasis:'exclusive',taxRate:.08},{unit:'箱',perBase:1/15,price:3000,taxBasis:'exclusive',taxRate:.08}]}];
async function setup(t,{draft={},saveError=false,pdfError=false,savedItems=null,recognizeWait=false,prepareAttachment,uploadWait=false,uploadFailure=null}={}){
 const dom=new JSDOM('<main></main><div id="overlay"></div>',{url:'https://dispatch.test/?page=dispatch',runScripts:'outside-only'});t.after(()=>dom.window.close());const w=dom.window,ui={role:'admin',page:'dispatch'},principal={tenantId:'t1',userId:'u1'},calls=[],exports=[],prints=[];
 w.sessionStorage.setItem('kuraflow-dispatch:'+JSON.stringify(['t1','u1']),JSON.stringify({storeId:'s1',deliveryDate:'2026-10-30',text:'牛骨2箱',note:'',attachments:[],rows:[{source:'牛骨2箱',productId:'p1',unit:'箱',qty:2,reason:'',reviewed:false}],warnings:[],catalogue,acknowledged:false,...draft}));w.structuredClone=structuredClone;w.eval(bundle);
 const model={state:{orders:[]},getStores:()=>[{id:'s1',name:'门店 A'},{id:'s2',name:'门店 B'}],getStore:id=>({id,name:'门店 A'}),getProduct:id=>({id,name:'牛骨'}),refresh:async()=>{},confirmDispatchOrder:async body=>{calls.push(['save',body]);if(saveError)throw new Error('network interrupted');const order={id:'order-1',storeId:'s1',deliveryDate:body.deliveryDate,stage:'pending',entrySource:{documentTemplate:body.documentTemplate},items:savedItems||[{productId:'p1',productName:'牛骨',category:'冷冻品',unit:'箱',qty:2,price:3000,taxBasis:'exclusive',taxRate:.08}]};model.state.orders.push(order);return order;}};
 let api;const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));const button=(label,action,type,extra='')=>`<button data-action="${action}" ${extra}>${label}</button>`;
 const render=()=>{w.document.querySelector('main').innerHTML=api.page();};
 api=w.Dispatch.createDispatchUI({model,ui,principal,escape:esc,money:n=>'¥'+n,button,icon:()=>'',today:'2026-10-29',titleHeading:t=>`<h1>${t}</h1>`,render,modal:(title,body,footer)=>w.document.querySelector('#overlay').innerHTML=`<h2>${title}</h2>${body}${footer}`,closeOverlay:()=>w.document.querySelector('#overlay').innerHTML='',prepareAttachment:prepareAttachment|| (async file=>({id:'attachment-'+file.name,name:file.name,kind:'image'})),request:async(path,body,options={})=>{calls.push([path,body]);if(path==='/api/flow/dispatch/status')return {enabled:true,available:true,model:'fixture-model'};if(path==='/api/flow/dispatch/attachments'){if(uploadFailure){const failure=uploadFailure;uploadFailure=null;throw failure;}if(uploadWait)await new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true}));return {attachment:{id:body.id,name:body.name,kind:body.kind}};}if(path.endsWith('/recognize')&&recognizeWait)return new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true}));if(path.endsWith('/recognize'))return {draft:{rows:[{source:'不明商品 2',productId:'',unit:'',qty:2,reason:'名称不明确'}],warnings:['请核对单位']},catalogue};throw new Error(path);},printRecords:async entries=>{prints.push(...entries);if(pdfError)throw new Error('Print failure');},exportRecords:async entries=>{exports.push(...entries.map(entry=>entry.record));if(pdfError)throw new Error('PDF failure');}});
 render();await new Promise(resolve=>setTimeout(resolve,0));return {w,api,ui,calls,exports,prints,render};
}
test('review is read-only until explicit confirmation, saved PDF failures retain an export-only receipt',async t=>{
 const h=await setup(t,{pdfError:true});await h.api.handleAction('dispatch-review',{});assert.equal(h.calls.filter(x=>x[0]==='save').length,0);assert.match(h.w.document.querySelector('#overlay').textContent,/6000/);assert.equal(h.w.document.querySelector('script'),null);
 await h.api.handleAction('dispatch-confirm',{disabled:false});assert.equal(h.calls.filter(x=>x[0]==='save').length,1);assert.match(h.w.document.body.textContent,/货单已保存|PDF failure/);assert.ok(h.w.document.querySelector('[data-action="dispatch-export"]'));
 await h.api.handleAction('dispatch-export',{});assert.equal(h.calls.filter(x=>x[0]==='save').length,1);assert.equal(h.exports.length,2);
});
test('unmatched products and unreviewed ambiguity cannot open save confirmation',async t=>{
 const h=await setup(t,{draft:{rows:[{source:'鸡肉1',productId:'',unit:'',qty:1,reason:'多种可能'}]}});await h.api.handleAction('dispatch-review',{});assert.equal(h.w.document.querySelector('#overlay').textContent,'');assert.match(h.w.document.body.textContent,/请先核对/);assert.equal(h.calls.filter(x=>x[0]==='save').length,0);
});
test('raw text edits preserve the draft but prevent stale recognition from being saved',async t=>{
 const h=await setup(t,{draft:{recognizedInput:JSON.stringify(['牛骨2箱',[]])}});const field=h.w.document.querySelector('[data-dispatch-field="text"]');field.value='牛骨3箱';h.api.handleInput(field);await h.api.handleAction('dispatch-review',{});assert.match(h.w.document.body.textContent,/原始内容已更改/);assert.equal(h.calls.filter(x=>x[0]==='save').length,0);
 assert.match(h.w.sessionStorage.getItem('kuraflow-dispatch:'+JSON.stringify(['t1','u1'])),/牛骨3箱/);
});
test('an uncertain save locks draft editing and retries the original request ID',async t=>{
 const h=await setup(t,{saveError:true});await h.api.handleAction('dispatch-review',{});await h.api.handleAction('dispatch-confirm',{});const first=h.calls.find(x=>x[0]==='save')[1];assert.ok(h.w.document.querySelector('[data-action="dispatch-retry-save"]'));assert.ok(h.w.document.querySelector('fieldset[disabled]'));
 await h.api.handleAction('dispatch-clear',{});assert.equal(h.w.document.querySelector('#overlay').textContent,'');await h.api.handleAction('dispatch-retry-save',{});const saves=h.calls.filter(x=>x[0]==='save');assert.equal(saves.length,2);assert.equal(saves[1][1].requestId,first.requestId);
});
test('recognition sends only the selected store, date and source; response stays an editable draft',async t=>{
 const h=await setup(t,{draft:{rows:[]}});await h.api.handleAction('dispatch-recognize',{});const sent=h.calls.find(x=>x[0].endsWith('/recognize'))[1];assert.deepEqual(Object.keys(sent).sort(),['attachments','deliveryDate','storeId','text']);assert.equal(sent.storeId,'s1');assert.match(h.w.document.body.textContent,/名称不明确/);assert.equal(h.calls.filter(x=>x[0]==='save').length,0);
});
test('template defaults to general, survives refresh, and resets for a new order',async t=>{
 const h=await setup(t);let select=h.w.document.querySelector('[data-dispatch-field="documentTemplate"]');assert.equal(select.value,'general');select.value='beverage-split';await h.api.handleChange(select);
 assert.equal(h.w.document.querySelector('[data-dispatch-field="documentTemplate"]').value,'beverage-split');assert.equal(JSON.parse(h.w.sessionStorage.getItem('kuraflow-dispatch:'+JSON.stringify(['t1','u1']))).documentTemplate,'beverage-split');
 await h.api.handleAction('dispatch-review',{});assert.match(h.w.document.querySelector('#overlay').textContent,/饮品拆分模板/);await h.api.handleAction('dispatch-confirm',{});assert.equal(h.calls.find(x=>x[0]==='save')[1].documentTemplate,'beverage-split');
 await h.api.handleAction('dispatch-new',{});assert.equal(h.w.document.querySelector('[data-dispatch-field="documentTemplate"]').value,'general');
});
test('split receipt exports both groups or a chosen group, and template changes never re-save',async t=>{
 const h=await setup(t,{draft:{documentTemplate:'beverage-split'},savedItems:[{productId:'p1',productName:'牛骨',category:'冷冻品',unit:'箱',qty:2,price:3000,taxBasis:'exclusive',taxRate:.08},{productId:'p2',productName:'橙汁',category:'饮品',unit:'瓶',qty:3,price:100,taxBasis:'exclusive',taxRate:.08}]});
 await h.api.handleAction('dispatch-review',{});await h.api.handleAction('dispatch-confirm',{});assert.equal(h.exports.length,2);assert.equal(h.exports[0].lines[0].name,'橙汁');assert.equal(h.exports[1].lines[0].name,'牛骨');assert.equal(h.w.document.querySelectorAll('[data-action="dispatch-export-part"]').length,2);
 await h.api.handleAction('dispatch-export-part',{dataset:{kind:'beverages'}});assert.equal(h.exports.at(-1).lines.length,1);assert.equal(h.exports.at(-1).lines[0].name,'橙汁');
 const select=h.w.document.querySelector('[data-dispatch-field="documentTemplate"]');select.value='general';await h.api.handleChange(select);await h.api.handleAction('dispatch-export',{});assert.equal(h.exports.at(-1).lines.length,2);assert.equal(h.calls.filter(x=>x[0]==='save').length,1);
});
test('template cannot change while the save result is uncertain',async t=>{
 const h=await setup(t,{saveError:true});await h.api.handleAction('dispatch-review',{});await h.api.handleAction('dispatch-confirm',{});const select=h.w.document.querySelector('[data-dispatch-field="documentTemplate"]');select.value='beverage-split';await h.api.handleChange(select);h.render();assert.equal(h.w.document.querySelector('[data-dispatch-field="documentTemplate"]').value,'general');
});

test('stopping recognition preserves the draft without a false network error',async t=>{
 const h=await setup(t,{draft:{rows:[]},recognizeWait:true});const request=h.api.handleAction('dispatch-recognize',{});
 await new Promise(resolve=>setTimeout(resolve,0));assert.ok(h.w.document.querySelector('[data-action="dispatch-stop"]'));
 await h.api.handleAction('dispatch-stop',{});await request;
 assert.equal(h.w.document.querySelector('.dispatch-error'),null);assert.equal(h.w.document.querySelector('[data-dispatch-field="text"]').value,'牛骨2箱');assert.equal(h.calls.filter(x=>x[0]==='save').length,0);
});

const settle=()=>new Promise(resolve=>setTimeout(resolve,15));
function transfer(h,type,files,extra={}){
 const data={files,items:[],types:files.length?['Files']:[],...extra};
 const event={type,target:h.w.document.querySelector('.dispatch-upload'),preventDefault(){this.prevented=true;},...(type==='paste'?{clipboardData:data}:{dataTransfer:data})};
 const handled=h.api.handleTransfer(event);return {event,handled};
}
test('drop and clipboard image files use the same upload route without saving or recognizing',async t=>{
 const h=await setup(t);const image=new h.w.File(['png'],'wechat.png',{type:'image/png'});
 const drop=transfer(h,'drop',[image]);assert.equal(drop.event.prevented,true);await settle();
 assert.equal(h.w.document.querySelectorAll('.dispatch-file').length,1);
 const clipboard=new h.w.File(['png'],'image',{type:'image/png'});
 const paste=transfer(h,'paste',[],{items:[{kind:'file',getAsFile:()=>clipboard}]});assert.equal(paste.event.prevented,true);await settle();
 const uploads=h.calls.filter(([path])=>path==='/api/flow/dispatch/attachments');assert.equal(uploads.length,2);assert.match(uploads[1][1].name,/\.png$/);
 assert.equal(h.w.document.querySelector('[data-dispatch-field="text"]').value,'牛骨2箱');
 assert.equal(h.calls.some(([path])=>path==='save'||path.endsWith('/recognize')),false);
});
test('ordinary text paste and transfers outside dispatch are untouched',async t=>{
 const h=await setup(t);assert.equal(transfer(h,'paste',[],{types:['text/plain']}).handled,false);
 h.ui.page='orders';assert.equal(transfer(h,'drop',[new h.w.File(['x'],'x.png')]).handled,false);
 h.ui.page='dispatch';h.api.setEnabled(false);assert.equal(transfer(h,'paste',[new h.w.File(['x'],'x.png')]).handled,false);
 assert.equal(h.calls.some(([path])=>path==='/api/flow/dispatch/attachments'),false);
});
test('drag feedback stays inside the source area and image links are never fetched',async t=>{
 const h=await setup(t),file=new h.w.File(['x'],'x.png');
 transfer(h,'dragover',[file]);assert.ok(h.w.document.querySelector('.dispatch-drag-active'));
 h.api.handleTransfer({type:'dragleave',target:h.w.document.querySelector('.dispatch-upload'),relatedTarget:null});assert.equal(h.w.document.querySelector('.dispatch-drag-active'),null);
 const result=transfer(h,'drop',[],{types:['text/html','text/uri-list'],getData:type=>type==='text/html'?'<img src="https://outside.test/private.png">':''});
 assert.equal(result.event.prevented,true);assert.match(h.w.document.body.textContent,/没有读取到图片/);
 assert.equal(h.calls.some(([path])=>path!=='/api/flow/dispatch/status'),false);
});
test('attachment count and byte limits apply to an entire incoming batch before upload',async t=>{
 const h=await setup(t,{draft:{attachments:[{id:'one',name:'one.png'},{id:'two',name:'two.png'}]}});
 transfer(h,'drop',[new h.w.File(['x'],'x.png'),new h.w.File(['y'],'y.png')]);await settle();assert.match(h.w.document.body.textContent,/最多上传 3/);
 const large=new h.w.File(['x'],'large.png');Object.defineProperty(large,'size',{value:10*1024*1024+1});
 transfer(h,'paste',[large]);await settle();assert.match(h.w.document.body.textContent,/10 MB/);
 assert.equal(h.calls.some(([path])=>path==='/api/flow/dispatch/attachments'),false);
});
test('busy uploads ignore a second drop and stop when the feature is disabled',async t=>{
 const h=await setup(t,{uploadWait:true}),file=new h.w.File(['x'],'x.png');
 transfer(h,'drop',[file]);await settle();transfer(h,'paste',[file]);await settle();
 assert.equal(h.calls.filter(([path])=>path==='/api/flow/dispatch/attachments').length,1);
 h.api.setEnabled(false);await settle();assert.equal(h.w.document.querySelectorAll('.dispatch-file').length,0);
});
test('printing a saved split receipt respects the selected group and never creates another order',async t=>{
 const h=await setup(t,{draft:{documentTemplate:'beverage-split'},savedItems:[{productId:'p1',productName:'牛骨',category:'冷冻品',unit:'箱',qty:2,price:3000,taxBasis:'exclusive',taxRate:.08},{productId:'p2',productName:'橙汁',category:'饮品',unit:'瓶',qty:3,price:100,taxBasis:'exclusive',taxRate:.08}]});
 await h.api.handleAction('dispatch-review',{});await h.api.handleAction('dispatch-confirm',{});
 assert.equal(h.w.document.querySelectorAll('[data-action="dispatch-print-part"]').length,2);
 await h.api.handleAction('dispatch-print',{});assert.deepEqual(h.prints.map(x=>x.kind),['beverages','other']);
 await h.api.handleAction('dispatch-print-part',{dataset:{kind:'beverages'}});assert.equal(h.prints.at(-1).record.lines.length,1);
 assert.equal(h.calls.filter(([path])=>path==='save').length,1);
});
test('editing unit price updates amounts without rerendering and confirms original quote separately',async t=>{
 const h=await setup(t),field=h.w.document.querySelector('[data-dispatch-field="overridePrice"]');assert.equal(field.value,'3000');
 field.focus();field.value='2800.25';h.api.handleInput(field);
 assert.equal(h.w.document.querySelector('[data-dispatch-field="overridePrice"]'),field);assert.equal(h.w.document.activeElement,field);
 assert.equal(h.w.document.querySelector('.dispatch-amount strong').textContent,'¥5600.5');assert.equal(h.w.document.querySelector('.dispatch-review-total strong').textContent,'¥5600.5');
  assert.match(h.w.document.querySelector('.dispatch-price small').textContent,/未税 · 8%/);
  assert.match(h.w.document.querySelector('.dispatch-tax-summary').textContent,/消费税（8%）¥448.04/);
  assert.match(h.w.document.querySelector('.dispatch-tax-summary').textContent,/含税合计¥6048.54/);
 h.render();assert.equal(h.w.document.querySelector('[data-dispatch-field="overridePrice"]').value,'2800.25');
 await h.api.handleAction('dispatch-review',{});assert.match(h.w.document.querySelector('#overlay').textContent,/2800.25/);
 await h.api.handleAction('dispatch-confirm',{});const body=h.calls.find(([path])=>path==='save')[1];assert.equal(body.rows[0].overridePrice,'2800.25');assert.equal(body.expectedQuotes.p1.price,3000);
});
test('missing tax is named while confirmed taxes remain visible in the review',async t=>{
 const h=await setup(t,{draft:{catalogue:[...catalogue,{id:'p2',name:'缺税商品',units:[{unit:'袋',price:100,taxBasis:'unspecified',taxRate:null}]}],rows:[{source:'牛骨',productId:'p1',unit:'箱',qty:2},{source:'缺税',productId:'p2',unit:'袋',qty:1}]}});
 const summary=h.w.document.querySelector('.dispatch-tax-summary').textContent;
 assert.match(summary,/已确认消费税（8%）¥480/);assert.match(summary,/含税合计待确认/);assert.match(summary,/以下商品税率未确认：缺税商品/);
});
test('reset and unit changes clear one-off price, while blank input cannot be confirmed',async t=>{
 const h=await setup(t);let field=h.w.document.querySelector('[data-dispatch-field="overridePrice"]');field.value='';h.api.handleInput(field);
 await h.api.handleAction('dispatch-review',{});assert.match(h.w.document.body.textContent,/请填写有效单价/);assert.equal(h.calls.some(([path])=>path==='save'),false);
 await h.api.handleAction('dispatch-reset-price',{dataset:{index:'0'}});assert.equal(h.w.document.querySelector('[data-dispatch-field="overridePrice"]').value,'3000');
 field=h.w.document.querySelector('[data-dispatch-field="overridePrice"]');field.value='2500';h.api.handleInput(field);
 const unit=h.w.document.querySelector('[data-dispatch-field="unit"]');unit.value='KG';await h.api.handleChange(unit);
 assert.equal(h.w.document.querySelector('[data-dispatch-field="overridePrice"]').value,'200');
 assert.equal(h.w.document.querySelector('[data-action="dispatch-reset-price"]').hidden,true);
});

test('interrupted attachment response retries the same payload once, but permission errors do not retry',async t=>{
 const h=await setup(t,{uploadFailure:new Error('服务器响应未完整接收，请重试。')});
 const field=h.w.document.querySelector('#dispatch-files');Object.defineProperty(field,'files',{value:[new h.w.File(['x'],'photo.heic',{type:'image/heic'})]});
 await h.api.handleChange(field);const calls=h.calls.filter(([path])=>path==='/api/flow/dispatch/attachments');assert.equal(calls.length,2);assert.strictEqual(calls[0][1],calls[1][1]);assert.equal(h.w.document.querySelectorAll('.dispatch-file').length,1);
 const denied=await setup(t,{uploadFailure:Object.assign(new Error('禁止'),{status:403})}),input=denied.w.document.querySelector('#dispatch-files');Object.defineProperty(input,'files',{value:[new denied.w.File(['x'],'photo.jpg',{type:'image/jpeg'})]});await denied.api.handleChange(input);assert.equal(denied.calls.filter(([path])=>path==='/api/flow/dispatch/attachments').length,1);
});

test('order name edits preserve the input and appear escaped in confirmation; row deletion persists',async t=>{
 const h=await setup(t),input=h.w.document.querySelector('[data-dispatch-field="overrideName"]');input.value='牛骨 <img src=x>';
 h.api.handleInput(input);await h.api.handleChange(input);assert.strictEqual(h.w.document.querySelector('[data-dispatch-field="overrideName"]'),input);
 assert.equal(JSON.parse(h.w.sessionStorage.getItem('kuraflow-dispatch:'+JSON.stringify(['t1','u1']))).rows[0].overrideName,'牛骨 <img src=x>');
 await h.api.handleAction('dispatch-review',{});assert.match(h.w.document.querySelector('#overlay').textContent,/牛骨 <img src=x>/);assert.equal(h.w.document.querySelector('#overlay img'),null);
 await h.api.handleAction('dispatch-remove-row',{dataset:{index:'0'}});assert.equal(h.w.document.querySelectorAll('.dispatch-line').length,0);assert.equal(JSON.parse(h.w.sessionStorage.getItem('kuraflow-dispatch:'+JSON.stringify(['t1','u1']))).rows.length,0);
});
test('changing catalogue product clears the old order name and one-off price',async t=>{
 const h=await setup(t,{draft:{rows:[{source:'牛骨',productId:'p1',unit:'箱',qty:1,overrideName:'临时名字',overridePrice:123,reviewed:true}]}});
 const product=h.w.document.querySelector('[data-dispatch-field="productId"]');product.value='';await h.api.handleChange(product);
 const row=JSON.parse(h.w.sessionStorage.getItem('kuraflow-dispatch:'+JSON.stringify(['t1','u1']))).rows[0];assert.equal(row.overrideName,undefined);assert.equal(row.overridePrice,undefined);assert.equal(row.unit,'');
});
