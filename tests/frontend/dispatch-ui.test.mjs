import {test} from 'node:test';import assert from 'node:assert/strict';import {build} from 'esbuild';import {JSDOM} from 'jsdom';
const bundle=(await build({entryPoints:['src/features/orders/dispatch-ui.js'],bundle:true,write:false,format:'iife',globalName:'Dispatch',logLevel:'silent'})).outputFiles[0].text;
const catalogue=[{id:'p1',name:'牛骨 <script>x</script>',spec:'15kg/箱',units:[{unit:'KG',perBase:1,price:200,taxBasis:'exclusive',taxRate:.08},{unit:'箱',perBase:1/15,price:3000,taxBasis:'exclusive',taxRate:.08}]}];
async function setup(t,{draft={},saveError=false,pdfError=false,savedItems=null,recognizeWait=false,prepareAttachment,uploadWait=false,uploadFailure=null,getToday=null,saveWait=null,initialOrders=[],recognizeResult=null,attachmentResult=null,templateWait=null,templateError=null,templateAfterSaveFailure=false,templateReceipts=new Map(),stores=[{id:'s1',name:'门店 A'},{id:'s2',name:'门店 B'}]}={}){
 const dom=new JSDOM('<main></main><div id="overlay"></div>',{url:'https://dispatch.test/?page=dispatch',runScripts:'outside-only'});t.after(()=>dom.window.close());const w=dom.window,ui={role:'admin',page:'dispatch'},principal={tenantId:'t1',userId:'u1'},calls=[],exports=[],prints=[],exportOptions=[];
 w.sessionStorage.setItem('kuraflow-dispatch:'+JSON.stringify(['t1','u1']),JSON.stringify({storeId:'s1',deliveryDate:'2026-10-30',text:'牛骨2箱',note:'',attachments:[],rows:[{source:'牛骨2箱',productId:'p1',unit:'箱',qty:2,reason:'',reviewed:false}],warnings:[],catalogue,acknowledged:false,...draft}));w.structuredClone=structuredClone;w.eval(bundle);
 const model={state:{orders:initialOrders,products:catalogue},getStoreQuotePlan:()=>null,getSaleUnits:id=>catalogue.find(p=>p.id===id)?.units||[],getUnitQuote:(store,id,unit)=>catalogue.find(p=>p.id===id)?.units.find(q=>q.unit===unit),getStores:()=>stores,getStore:id=>stores.find(store=>store.id===id)||null,getProduct:id=>({id,name:'牛骨'}),refresh:async()=>{},confirmDispatchOrder:async body=>{calls.push(['save',body]);if(saveWait)await saveWait;if(saveError)throw new Error('network interrupted');const order={id:'order-1',storeId:'s1',deliveryDate:body.deliveryDate,stage:body.entryMode||'pending',documentRoundingPolicy:'jpy-document-half-up-v1',entrySource:{documentTemplate:body.documentTemplate,entryMode:body.entryMode},documentNote:body.documentNote,items:savedItems||[{productId:'p1',productName:'牛骨',category:'冷冻品',unit:'箱',qty:2,price:3000,taxBasis:'exclusive',taxRate:.08}]};model.state.orders.push(order);return order;}};
 model.setOrderDocumentTemplate=async(orderId,template,expectedEditVersion,requestId)=>{calls.push(['template',{orderId,template,expectedEditVersion,requestId}]);if(templateWait)await templateWait;if(templateError)throw templateError;if(templateReceipts.has(requestId))return templateReceipts.get(requestId);const current=model.state.orders.find(order=>order.id===orderId);if((current.editVersion||0)!==expectedEditVersion)throw Object.assign(new Error('order changed'),{status:409});const saved={...current,documentTemplate:template,editVersion:expectedEditVersion+1};model.state.orders[model.state.orders.indexOf(current)]=saved;templateReceipts.set(requestId,saved);if(templateAfterSaveFailure){templateAfterSaveFailure=false;throw new Error('network interrupted');}return saved;};
 let api;const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));const button=(label,action,type,extra='')=>`<button data-action="${action}" ${extra}>${label}</button>`;
 const render=()=>{w.document.querySelector('main').innerHTML=api.page();};
 api=w.Dispatch.createDispatchUI({model,ui,principal,escape:esc,money:n=>'¥'+n,button,icon:()=>'',today:'2026-10-29',getToday,titleHeading:t=>`<h1>${t}</h1>`,render,modal:(title,body,footer)=>w.document.querySelector('#overlay').innerHTML=`<h2>${title}</h2>${body}${footer}`,closeOverlay:()=>w.document.querySelector('#overlay').innerHTML='',prepareAttachment:prepareAttachment|| (async file=>({id:'attachment-'+file.name,name:file.name,kind:'image'})),request:async(path,body,options={})=>{calls.push([path,body]);if(path==='/api/flow/dispatch/status')return {enabled:true,available:true,model:'fixture-model'};if(path==='/api/flow/dispatch/attachments'){if(uploadFailure){const failure=uploadFailure;uploadFailure=null;throw failure;}if(uploadWait)await new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true}));return {attachment:{id:body.id,name:body.name,kind:body.kind}};}if(path.endsWith('/recognize')&&recognizeWait)return new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true}));if(path.startsWith('/api/flow/dispatch/attachments/')&&attachmentResult)return attachmentResult;if(path.endsWith('/recognize')&&recognizeResult)return recognizeResult;if(path.endsWith('/recognize'))return {draft:{rows:[{source:'不明商品 2',productId:'',unit:'',qty:2,reason:'名称不明确'}],warnings:['请核对单位']},catalogue};throw new Error(path);},printRecords:async entries=>{prints.push(...entries);if(pdfError)throw new Error('Print failure');},exportRecords:async(entries,el,options)=>{exportOptions.push(options);exports.push(...entries.map(entry=>entry.record));if(pdfError)throw new Error('PDF failure');}});
 render();await new Promise(resolve=>setTimeout(resolve,0));return {w,api,ui,calls,exports,prints,render,model,templateReceipts,exportOptions};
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

test('a client-update gate preserves the original assisted-order request across refresh and shows an explicit refresh message',async t=>{
 const h=await setup(t),key='kuraflow-dispatch:'+JSON.stringify(['t1','u1']);
 await h.api.handleAction('dispatch-review',{});const original=JSON.parse(h.w.sessionStorage.getItem(key));
 h.model.confirmDispatchOrder=async()=>{throw Object.assign(new Error('outdated client'),{status:409,code:'CLIENT_UPDATE_REQUIRED'});};
 await h.api.handleAction('dispatch-confirm',{});const pending=JSON.parse(h.w.sessionStorage.getItem(key));
 assert.equal(pending.uncertain,true);assert.equal(pending.requestId,original.requestId);assert.deepEqual(pending.confirmBody,original.confirmBody);assert.deepEqual(pending.rows,original.rows);
 assert.match(h.w.document.querySelector('.dispatch-error').textContent,/页面已更新，请刷新后继续/);assert.ok(h.w.document.querySelector('fieldset[disabled]'));assert.ok(h.w.document.querySelector('[data-action="dispatch-retry-save"]'));
 const refreshed=await setup(t,{draft:pending});await refreshed.api.handleAction('dispatch-retry-save',{});const saved=refreshed.calls.find(([type])=>type==='save')[1];
 assert.deepEqual(JSON.parse(JSON.stringify(saved)),original.confirmBody);assert.equal(JSON.parse(refreshed.w.sessionStorage.getItem(key)).uncertain,false);
});

test('a client-update gate also retains an unresolved document-template request',async t=>{
 const order=receiptOrder(),h=await setup(t,{draft:{saved:order,documentTemplate:'general'},initialOrders:[order],templateError:Object.assign(new Error('outdated client'),{status:409,code:'CLIENT_UPDATE_REQUIRED'})});
 const select=h.w.document.querySelector('[data-dispatch-field="documentTemplate"]');select.value='beverage-split';await h.api.handleChange(select);
 const key='kuraflow-dispatch:'+JSON.stringify(['t1','u1']),pending=JSON.parse(h.w.sessionStorage.getItem(key));assert.ok(pending.templateChange?.requestId);assert.equal(pending.templateChange.template,'beverage-split');
 assert.match(h.w.document.querySelector('.dispatch-error').textContent,/页面已更新，请刷新后继续/);
 await h.api.handleAction('dispatch-retry-template',{});assert.deepEqual(JSON.parse(h.w.sessionStorage.getItem(key)).templateChange,pending.templateChange);assert.equal(h.exports.length,0);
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
test('split receipt exports saved groups and template changes update the existing order only',async t=>{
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

test('empty dispatch dates reset on a new visit and a new sheet uses the live business day',async t=>{
 let day='2026-11-16';const h=await setup(t,{draft:{rows:[],text:'',note:'',attachments:[],deliveryDate:'2026-10-17'},getToday:()=>day});
 assert.equal(h.w.document.querySelector('[data-dispatch-field="deliveryDate"]').value,day);
 day='2026-11-17';assert.equal(h.api.refreshDefaultDate(),true);h.render();assert.equal(h.w.document.querySelector('[data-dispatch-field="deliveryDate"]').value,day);
 day='2026-11-18';await h.api.handleAction('dispatch-new',{});assert.equal(h.w.document.querySelector('[data-dispatch-field="deliveryDate"]').value,day);
});
test('dispatch rollover preserves a meaningful historical draft and uncertain save',async t=>{
 let day='2026-11-16';const h=await setup(t,{draft:{deliveryDate:'2026-10-17'},getToday:()=>day});assert.equal(h.w.document.querySelector('[data-dispatch-field="deliveryDate"]').value,'2026-10-17');day='2026-11-17';assert.equal(h.api.refreshDefaultDate(),false);
 const uncertain=await setup(t,{draft:{rows:[],text:'',note:'',attachments:[],deliveryDate:'2026-10-17',uncertain:true},getToday:()=>day});assert.equal(uncertain.api.refreshDefaultDate(),false);assert.equal(uncertain.w.document.querySelector('[data-dispatch-field="deliveryDate"]').value,'2026-10-17');
});

test('general warnings require no global checkbox while a missing unit remains a row-level blocker',async t=>{
 const h=await setup(t,{draft:{warnings:['格式已统一'],rows:[{source:'牛骨2',productId:'p1',unit:'',qty:2,reason:'单位缺失，请核对。',reviewed:false}]}});
 assert.equal(h.w.document.querySelector('[data-dispatch-field="acknowledged"]'),null);
 await h.api.handleAction('dispatch-review',{});assert.equal(h.w.document.querySelector('#overlay').textContent,'');
 const unit=h.w.document.querySelector('[data-dispatch-field="unit"]');unit.value='箱';await h.api.handleChange(unit);
 await h.api.handleAction('dispatch-review',{});assert.match(h.w.document.querySelector('#overlay').textContent,/确认货单/);assert.equal(h.calls.some(([path])=>path==='save'),false);
});
test('moving lines out is visible and reversible; an all-excluded draft cannot be saved',async t=>{
 const h=await setup(t,{draft:{rows:[{source:'牛骨2箱',productId:'p1',unit:'箱',qty:2,overridePrice:2900,overrideName:'本次牛骨'}]}});
 await h.api.handleAction('dispatch-remove-row',{dataset:{index:'0'}});assert.match(h.w.document.querySelector('.dispatch-excluded').textContent,/牛骨2箱.*本次手动移出.*恢复到本单/);
 await h.api.handleAction('dispatch-review',{});assert.equal(h.w.document.querySelector('#overlay').textContent,'');assert.equal(h.calls.some(([path])=>path==='save'),false);
 await h.api.handleAction('dispatch-restore-row',{dataset:{index:'0'}});assert.equal(h.w.document.querySelector('[data-dispatch-field="overridePrice"]').value,'2900');assert.equal(h.w.document.querySelector('[data-dispatch-field="overrideName"]').value,'本次牛骨');assert.equal(h.w.document.querySelector('.dispatch-excluded'),null);
});
test('category exclusion only moves the explicitly selected matched category and preserves unknown lines',async t=>{
 const products=[{...catalogue[0],category:'肉类'},{id:'p2',name:'青菜',category:'蔬菜',units:[{unit:'袋',price:100,taxBasis:'exclusive',taxRate:.08}]}];
 const h=await setup(t,{draft:{catalogue:products,rows:[{source:'牛骨2箱',productId:'p1',unit:'箱',qty:2},{source:'青菜1袋',productId:'p2',unit:'袋',qty:1},{source:'不明2',productId:'',unit:'',qty:2,reason:'名称不明'}]}});
 const category=h.w.document.querySelector('[data-dispatch-field="excludeCategory"]');assert.equal(category.value,'');category.value='蔬菜';await h.api.handleChange(category);await h.api.handleAction('dispatch-exclude-category',{});
 const stored=JSON.parse(h.w.sessionStorage.getItem('kuraflow-dispatch:'+JSON.stringify(['t1','u1'])));assert.deepEqual(stored.rows.map(row=>row.productId),['p1','']);assert.equal(stored.excludedRows[0].productId,'p2');assert.match(stored.excludedRows[0].exclusionReason,/蔬菜/);
 await h.api.handleAction('dispatch-restore-row',{dataset:{index:'0'}});assert.equal(h.w.document.querySelectorAll('.dispatch-line').length,3);
});
test('source candidates require explicit adoption and never infer tomorrow from today',async t=>{
 const h=await setup(t,{draft:{storeId:'s1',text:'门店 B\n配送 2026-11-24\n明天送牛骨2箱',rows:[]}});
 await h.api.handleAction('dispatch-find-targets',{});assert.equal(h.w.document.querySelector('[data-dispatch-field="storeId"]').value,'s1');assert.equal(h.w.document.querySelector('[data-dispatch-field="deliveryDate"]').value,'2026-10-30');assert.match(h.w.document.body.textContent,/相对日期请按消息时间手动选择/);
 await h.api.handleAction('dispatch-use-store',{dataset:{index:'0'}});assert.equal(h.w.document.querySelector('[data-dispatch-field="storeId"]').value,'s2');
 await h.api.handleAction('dispatch-use-date',{dataset:{index:'0'}});assert.equal(h.w.document.querySelector('[data-dispatch-field="deliveryDate"]').value,'2026-11-24');assert.equal(h.calls.some(([path])=>path==='save'),false);
});
test('attachment candidate lookup works without choosing a store and cannot overwrite a manual selection',async t=>{
 const h=await setup(t,{draft:{storeId:'',rows:[],text:'',attachments:[{id:'one',name:'聊天.png'}]},recognizeResult:{targets:{stores:[{storeId:'s2',source:'聊天.png · 图片 1',evidence:'门店 B'},{storeId:'foreign',source:'伪造',evidence:'其他厨房'}],dates:[{deliveryDate:'2026-11-25',source:'聊天.png · 图片 1',evidence:'配送2026-11-25'}],relativeDate:false}}});
 await h.api.handleAction('dispatch-find-targets',{});const body=h.calls.find(([path])=>path.endsWith('/recognize'))[1];assert.equal(body.targetsOnly,true);assert.equal(body.storeId,'');assert.equal(h.w.document.querySelector('[data-dispatch-field="storeId"]').value,'');assert.doesNotMatch(h.w.document.body.textContent,/其他厨房/);
 const store=h.w.document.querySelector('[data-dispatch-field="storeId"]');store.value='s1';await h.api.handleChange(store);assert.equal(h.w.document.querySelector('[data-dispatch-field="storeId"]').value,'s1');
 const input=h.w.document.querySelector('[data-dispatch-field="text"]');input.value='全新来源';h.api.handleInput(input);h.render();assert.equal(h.w.document.querySelector('[data-action="dispatch-use-date"]'),null);
});
test('ready entry is explicitly selected, confirmed and shown from the saved stage; document notes stay separate',async t=>{
 const h=await setup(t);const mode=h.w.document.querySelector('[data-dispatch-field="entryMode"]');assert.equal(mode.value,'pending');mode.value='ready';await h.api.handleChange(mode);
 for(const [key,value] of [['note','配送原备注'],['documentNote','仅本单客户备注']]){const field=h.w.document.querySelector(`[data-dispatch-field="${key}"]`);field.value=value;h.api.handleInput(field);}
 await h.api.handleAction('dispatch-review',{});assert.match(h.w.document.querySelector('#overlay').textContent,/将保存为待配送订单/);assert.match(h.w.document.querySelector('#overlay').textContent,/仅本单客户备注/);
 await h.api.handleAction('dispatch-confirm',{});const saved=h.calls.find(([path])=>path==='save')[1];assert.equal(saved.entryMode,'ready');assert.equal(saved.note,'配送原备注');assert.equal(saved.documentNote,'仅本单客户备注');assert.match(h.w.document.querySelector('.dispatch-receipt').textContent,/当前状态：待配送/);
 assert.equal(h.w.document.querySelector('[data-action="order-detail"]').textContent,'查看订单');assert.equal(h.w.document.querySelector('[data-action="dispatch-export"]').textContent,'查看纳品书');
 await h.api.handleAction('dispatch-remove-row',{dataset:{index:'0'}});assert.ok(h.w.document.querySelector('.dispatch-receipt'));await h.api.handleAction('dispatch-new',{});assert.equal(h.calls.filter(([path])=>path==='save').length,1);assert.equal(h.w.document.querySelector('[data-dispatch-field="entryMode"]').value,'pending');
});
test('save intent is persisted before network completion and a receipt can recover on reconstruction',async t=>{
 let complete;const pending=new Promise(resolve=>complete=resolve),h=await setup(t,{saveWait:pending});await h.api.handleAction('dispatch-review',{});const saving=h.api.handleAction('dispatch-confirm',{});
 const state=JSON.parse(h.w.sessionStorage.getItem('kuraflow-dispatch:'+JSON.stringify(['t1','u1'])));assert.equal(state.uncertain,true);assert.ok(state.confirmBody.requestId);
 const saved={id:'recovered-order',storeId:'s1',deliveryDate:state.deliveryDate,stage:'pending',createdBy:'u1',entryRequestId:'dispatch:'+state.requestId,items:[{productId:'p1',productName:'牛骨',unit:'箱',qty:2,price:3000}]};
 const restored=await setup(t,{draft:state,initialOrders:[saved]});assert.match(restored.w.document.querySelector('.dispatch-receipt').textContent,/recovered-order/);assert.equal(restored.calls.some(([path])=>path==='save'),false);
 complete();await saving;
});
test('attachment source preview supports explicit zoom and renders only authenticated image routes',async t=>{
 const id='12345678-1234-1234-1234-123456789abc',h=await setup(t,{draft:{attachments:[{id,name:'长图.png',kind:'image'}]},attachmentResult:{parts:[{label:'图片 1 · 分段 1/2',imageUrl:`/api/flow/dispatch/attachments/${id}/parts/0`,text:''},{label:'不受信任',imageUrl:'https://outside.test/image.jpg',text:'<img src=x>'}]}});
 await h.api.handleAction('dispatch-attachment',{dataset:{index:'0'}});assert.equal(h.w.document.querySelectorAll('#overlay img').length,1);const zoom=h.w.document.querySelector('[data-action="dispatch-zoom-source"]');await h.api.handleAction('dispatch-zoom-source',zoom);assert.equal(zoom.getAttribute('aria-pressed'),'true');assert.ok(h.w.document.querySelector('.dispatch-source-part.is-zoomed'));await h.api.handleAction('dispatch-zoom-source',zoom);assert.equal(zoom.getAttribute('aria-pressed'),'false');assert.match(h.w.document.querySelector('#overlay').textContent,/受大小限制/);
});

test('changing a quantity does not acknowledge unrelated ambiguous product evidence',async t=>{
 const h=await setup(t,{draft:{rows:[{source:'牛骨2箱',productId:'p1',unit:'箱',qty:2,reason:'多种商品可能，请逐项核对',reviewed:false}]}}),qty=h.w.document.querySelector('[data-dispatch-field="qty"]');qty.value='3';h.api.handleInput(qty);
 await h.api.handleAction('dispatch-review',{});assert.equal(h.w.document.querySelector('#overlay').textContent,'');assert.match(h.w.document.body.textContent,/请先核对识别提醒/);
});

const receiptOrder=(template='general',editVersion=3)=>({id:'saved-template-order',storeId:'s1',deliveryDate:'2026-11-20',stage:'ready',editVersion,entrySource:{documentTemplate:template},items:[{productId:'p1',productName:'牛骨',category:'冷冻品',unit:'箱',qty:1,price:100,taxBasis:'exclusive',taxRate:.08},{productId:'p2',productName:'橙汁',category:'饮品',unit:'瓶',qty:1,price:100,taxBasis:'exclusive',taxRate:.08}]});
test('saved template changes wait for the versioned order receipt before changing export groups',async t=>{
 let finish;const order=receiptOrder(),h=await setup(t,{draft:{saved:order,documentTemplate:'general'},initialOrders:[order],templateWait:new Promise(resolve=>finish=resolve)});
 const select=h.w.document.querySelector('[data-dispatch-field="documentTemplate"]');select.value='beverage-split';const update=h.api.handleChange(select);
 const before=JSON.parse(h.w.sessionStorage.getItem('kuraflow-dispatch:'+JSON.stringify(['t1','u1'])));assert.equal(before.documentTemplate,'general');assert.equal(before.saved.entrySource.documentTemplate,'general');assert.equal(before.templateChange.expectedEditVersion,3);assert.ok(before.templateChange.requestId);assert.equal(h.w.document.querySelector('[data-dispatch-field="documentTemplate"]').value,'general');assert.ok(h.w.document.querySelector('.dispatch-documents[disabled]'));
 await h.api.handleAction('dispatch-export',{});assert.equal(h.exports.length,0);finish();await update;
 assert.equal(h.model.state.orders.length,1);assert.equal(h.model.state.orders[0].editVersion,4);assert.equal(h.model.state.orders[0].documentTemplate,'beverage-split');assert.equal(h.model.state.orders[0].entrySource.documentTemplate,'general');assert.equal(h.w.document.querySelector('[data-dispatch-field="documentTemplate"]').value,'beverage-split');assert.equal(h.w.document.querySelectorAll('[data-action="dispatch-export-part"]').length,2);
 await h.api.handleAction('dispatch-export',{});assert.equal(h.exports.length,2);assert.equal(h.calls.some(([path])=>path==='save'),false);
});
test('a definitive template error keeps the saved selection and permits exports of that saved template',async t=>{
 const order=receiptOrder(),h=await setup(t,{draft:{saved:order},initialOrders:[order],templateError:Object.assign(new Error('forbidden'),{status:403})});
 const select=h.w.document.querySelector('[data-dispatch-field="documentTemplate"]');select.value='beverage-split';await h.api.handleChange(select);assert.equal(h.w.document.querySelector('[data-dispatch-field="documentTemplate"]').value,'general');assert.equal(h.w.document.querySelector('[data-action="dispatch-retry-template"]'),null);
 const stored=JSON.parse(h.w.sessionStorage.getItem('kuraflow-dispatch:'+JSON.stringify(['t1','u1'])));assert.equal(stored.templateChange,null);assert.equal(stored.saved.editVersion,3);await h.api.handleAction('dispatch-export',{});assert.equal(h.exports.length,1);assert.equal(h.exports[0].lines.length,2);
});
test('an uncertain template request blocks all document actions and survives reload with its exact request ID',async t=>{
 const order=receiptOrder(),h=await setup(t,{draft:{saved:order},initialOrders:[order],templateError:new Error('network interrupted')});const select=h.w.document.querySelector('[data-dispatch-field="documentTemplate"]');select.value='beverage-split';await h.api.handleChange(select);
 const state=JSON.parse(h.w.sessionStorage.getItem('kuraflow-dispatch:'+JSON.stringify(['t1','u1']))),request=state.templateChange;assert.equal(state.documentTemplate,'general');assert.ok(h.w.document.querySelector('[data-action="dispatch-retry-template"]'));await h.api.handleAction('dispatch-export',{});await h.api.handleAction('dispatch-print',{});await h.api.handleAction('dispatch-new',{});assert.equal(h.exports.length,0);assert.equal(h.prints.length,0);assert.ok(h.w.document.querySelector('.dispatch-receipt'));
 const restored=await setup(t,{draft:state,initialOrders:[order]});await restored.api.handleAction('dispatch-retry-template',{});const retried=restored.calls.find(([path])=>path==='template')[1];assert.equal(retried.requestId,request.requestId);assert.equal(retried.expectedEditVersion,request.expectedEditVersion);assert.equal(restored.model.state.orders[0].editVersion,4);assert.equal(restored.w.document.querySelector('[data-action="dispatch-retry-template"]'),null);assert.equal(restored.calls.some(([path])=>path==='save'),false);
});
test('a template save with a lost response restores actual server state and verifies without a second version change',async t=>{
 const order=receiptOrder(),h=await setup(t,{draft:{saved:order},initialOrders:[order],templateAfterSaveFailure:true});const select=h.w.document.querySelector('[data-dispatch-field="documentTemplate"]');select.value='beverage-split';await h.api.handleChange(select);
 const state=JSON.parse(h.w.sessionStorage.getItem('kuraflow-dispatch:'+JSON.stringify(['t1','u1'])));assert.equal(state.documentTemplate,'general');assert.equal(h.model.state.orders[0].documentTemplate,'beverage-split');assert.equal(h.w.document.querySelector('[data-dispatch-field="documentTemplate"]').value,'general');
 const restored=await setup(t,{draft:state,initialOrders:h.model.state.orders,templateReceipts:h.templateReceipts});assert.equal(restored.w.document.querySelector('[data-dispatch-field="documentTemplate"]').value,'beverage-split');assert.ok(restored.w.document.querySelector('.dispatch-documents[disabled]'));await restored.api.handleAction('dispatch-retry-template',{});assert.equal(restored.model.state.orders[0].editVersion,4);assert.equal(restored.model.state.orders.length,1);assert.equal(restored.w.document.querySelector('[data-action="dispatch-retry-template"]'),null);
});
test('saved receipts restore the latest top-level template rather than a stale session or legacy source choice',async t=>{
 const previous=receiptOrder('beverage-split',2),current={...previous,documentTemplate:'general',editVersion:4},h=await setup(t,{draft:{saved:previous,documentTemplate:'beverage-split'},initialOrders:[current]});assert.equal(h.w.document.querySelector('[data-dispatch-field="documentTemplate"]').value,'general');assert.equal(h.w.document.querySelectorAll('[data-action="dispatch-export-part"]').length,0);await h.api.handleAction('dispatch-export',{});assert.equal(h.exports.length,1);assert.equal(h.calls.some(([path])=>path==='save'||path==='template'),false);
});

test('viewing one delivery note opens the PDF while multiple notes keep the ZIP download action',async t=>{
 const order=receiptOrder(),single=await setup(t,{draft:{saved:order},initialOrders:[order]});await single.api.handleAction('dispatch-export',{});assert.equal(single.exportOptions.at(-1).open,true);
 const splitOrder={...order,documentTemplate:'beverage-split'},split=await setup(t,{draft:{saved:splitOrder},initialOrders:[splitOrder]});await split.api.handleAction('dispatch-export',{});assert.equal(split.exportOptions.at(-1).open,false);assert.equal(split.exports.length,2);
 await split.api.handleAction('dispatch-export-part',{dataset:{kind:'beverages'}});assert.equal(split.exportOptions.at(-1).open,true);assert.equal(split.exports.at(-1).lines.length,1);assert.equal(split.calls.some(([path])=>path==='save'||path==='template'),false);
});

test('store options expose saved location metadata for search without changing names, IDs or accepting HTML',async t=>{
 const h=await setup(t,{stores:[{id:'s1',name:'楊國福',city:'京都',prefecture:'京都府',municipality:'京都市',ward:'下京区',address:'京都府京都市下京区',addressDetail:'河原町1号 <img src=x>'},{id:'s2',name:'楊國福',city:'大阪'},{id:'deleted',name:'已删除门店',city:'京都',deletedAt:'now'}]});
 const options=[...h.w.document.querySelector('[data-dispatch-field="storeId"]').options],kyoto=options.find(option=>option.value==='s1');assert.equal(kyoto.textContent,'楊國福');assert.match(kyoto.dataset.searchText,/京都府.*京都市.*下京区/);assert.match(kyoto.dataset.searchText,/河原町1号 <img src=x>/);assert.equal(h.w.document.querySelector('img'),null);assert.equal(options.find(option=>option.value==='s2').textContent,'楊國福');assert.equal(options.find(option=>option.value==='deleted'),undefined);
});

const roundedReviewProducts=[{id:'p1',name:'商品A',category:'冷冻品',units:[{unit:'KG',perBase:1,price:100.5,taxBasis:'exclusive',taxRate:0}]},{id:'p2',name:'商品B',category:'饮品',units:[{unit:'瓶',perBase:1,price:100.5,taxBasis:'exclusive',taxRate:0}]}];
const roundedReviewRows=[{source:'商品A 1KG',productId:'p1',unit:'KG',qty:1},{source:'商品B 1瓶',productId:'p2',unit:'瓶',qty:1}];
const roundedSavedItems=roundedReviewProducts.map(product=>({productId:product.id,productName:product.name,category:product.category,unit:product.units[0].unit,qty:1,price:100.5,taxBasis:'exclusive',taxRate:0}));
test('new split drafts, confirmation and saved receipts show per-document payable totals alongside gross',async t=>{
 const h=await setup(t,{draft:{catalogue:roundedReviewProducts,rows:roundedReviewRows,documentTemplate:'beverage-split'},savedItems:roundedSavedItems});
 const check=element=>{assert.match(element.textContent,/含税合计¥201/);assert.match(element.textContent,/纳品书应收合计¥202/);assert.match(element.textContent,/取整差额¥1/);};
 check(h.w.document.querySelector('.dispatch-review-total'));await h.api.handleAction('dispatch-review',{});check(h.w.document.querySelector('#overlay'));await h.api.handleAction('dispatch-confirm',{});check(h.w.document.querySelector('.dispatch-receipt'));assert.equal(h.exports.length,2);assert.ok(h.exports.every(record=>record.gross===100.5));
 const select=h.w.document.querySelector('[data-dispatch-field="documentTemplate"]');select.value='general';await h.api.handleChange(select);const receipt=h.w.document.querySelector('.dispatch-receipt').textContent;assert.match(receipt,/含税合计¥201/);assert.match(receipt,/纳品书应收合计¥201/);assert.match(receipt,/取整差额¥0/);
});
test('historical split receipts retain exact amounts when no new rounding policy was saved',async t=>{
 const order={...receiptOrder('beverage-split',1),items:roundedSavedItems},h=await setup(t,{draft:{saved:order},initialOrders:[order]});
 const summary=h.w.document.querySelector('.dispatch-tax-summary').textContent;assert.match(summary,/含税合计¥201/);assert.match(summary,/纳品书应收合计¥201/);assert.match(summary,/取整差额¥0/);assert.equal(h.model.state.orders[0].documentRoundingPolicy,undefined);assert.equal(h.calls.some(([path])=>path==='save'||path==='template'),false);
});
test('unknown tax keeps payable and rounding delta unconfirmed while confirmed tax remains visible',async t=>{
 const catalogue=[{...roundedReviewProducts[0],units:[{...roundedReviewProducts[0].units[0],taxRate:.08}]},{...roundedReviewProducts[1],units:[{...roundedReviewProducts[1].units[0],taxBasis:'unspecified',taxRate:null}]}],h=await setup(t,{draft:{catalogue,rows:roundedReviewRows,documentTemplate:'beverage-split'}});
 const summary=h.w.document.querySelector('.dispatch-tax-summary').textContent;assert.match(summary,/已确认消费税（8%）¥8.04/);assert.match(summary,/含税合计待确认/);assert.match(summary,/纳品书应收合计待确认/);assert.match(summary,/取整差额待确认/);assert.match(summary,/以下商品税率未确认：商品B/);
});
