import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {JSDOM} from 'jsdom';
import {safePDFFilename} from '../../src/ui/pdf-file.js';
const bundle=(await build({entryPoints:['src/ui/pdf-preview.js'],bundle:true,write:false,format:'iife',globalName:'PDFPreview',logLevel:'silent'})).outputFiles[0].text;
const tick=(delay=0)=>new Promise(resolve=>setTimeout(resolve,delay));
const bytes=new TextEncoder().encode('%PDF-1.7\n'+('synthetic-preview-only\n'.repeat(20))+'%%EOF');
const file=(name='测试门店_2026-11-21_纳品书.pdf')=>new File([bytes],name,{type:'application/pdf'});
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
async function fixture(t,{pages=3,canShare=true,share,load,getPage,render,transfer=false}={}){
 const dom=new JSDOM('<main id="app"><button id="origin">Open</button></main><aside id="already-hidden" aria-hidden="true"></aside>',{url:'https://preview.test/?page=orders&order=synthetic',pretendToBeVisual:true,runScripts:'outside-only'}),w=dom.window,d=w.document;
 w.File=File;w.Blob=Blob;w.TextEncoder=TextEncoder;w.TextDecoder=TextDecoder;w.scrollTo=()=>{};w.devicePixelRatio=2;
 const calls={shares:[],downloads:[],options:[],pages:[],renders:[],destroyed:[],cleaned:[],capabilities:[]},observers=[],views=[];let serial=0;
 Object.defineProperty(w.HTMLElement.prototype,'clientWidth',{configurable:true,get(){return this.classList?.contains('pdf-preview-scroll')?420:0;}});
 w.HTMLCanvasElement.prototype.getContext=function(){return {canvas:this};};
 w.IntersectionObserver=class{constructor(callback,options){this.callback=callback;this.options=options;this.targets=[];observers.push(this);}observe(target){this.targets.push(target);}disconnect(){this.disconnected=true;}emit(entries){this.callback(entries.map(([target,isIntersecting])=>({target,isIntersecting})));}};
 Object.defineProperty(w.navigator,'canShare',{configurable:true,value:value=>{calls.capabilities.push(value);return typeof canShare==='function'?canShare(value):canShare;}});
 Object.defineProperty(w.navigator,'share',{configurable:true,value:value=>{calls.shares.push(value);return share?share(value):Promise.resolve();}});
 const pdfjs={GlobalWorkerOptions:{},getDocument:options=>{
   const generation=++serial;calls.options.push(options);if(transfer)structuredClone(options.data.buffer,{transfer:[options.data.buffer]});
   const pdf={numPages:pages,destroy:async()=>{calls.destroyed.push('pdf-'+generation);},getPage:index=>{
     calls.pages.push([generation,index]);
     const page={getViewport:({scale})=>({width:1000*scale,height:700*scale}),cleanup(){calls.cleaned.push([generation,index]);},render:args=>{
       const pending=deferred(),task={promise:pending.promise,cancelled:false,cancel(){if(!this.cancelled){this.cancelled=true;pending.reject(Object.assign(new Error('cancelled'),{name:'RenderingCancelledException'}));}}};
       calls.renders.push({generation,index,args,task});if(render)render({generation,index,args,task,pending});else pending.resolve();return task;
     }};
     return Promise.resolve(getPage?getPage({generation,index,page}):page);
   }};
   return {promise:load?Promise.resolve(load({generation,pdf})):Promise.resolve(pdf),destroy:async()=>{calls.destroyed.push('task-'+generation);}};
 }};
 w.eval(bundle);d.getElementById('origin').focus();
 const show=async(input=file(),options={})=>{const view=await w.PDFPreview.showPDFPreview(input,{download:(...args)=>{calls.downloads.push(args);},loadPDFJS:async()=>pdfjs,...options});views.push(view);return view;};
 t.after(async()=>{for(const view of views)if(!view.closed)view.close();await tick(25);w.close();});
 const click=action=>{const button=d.querySelector(`[data-pdf-action="${action}"]`);assert.ok(button,action);button.click();return button;};
 return {w,d,calls,observers,show,click,pdfjs};
}

test('viewer initializes before rendering and share immediately sends exactly one completed File with no URL fields',async t=>{
 const h=await fixture(t),loading=deferred(),input=file(),view=await h.show(input,{loadPDFJS:()=>loading.promise});assert.ok(h.d.querySelector('[role="dialog"]'));assert.equal(h.calls.options.length,0);assert.equal(view.closed,false);
 let inClick=true;Object.defineProperty(h.w.navigator,'share',{configurable:true,value:payload=>{assert.equal(inClick,true);h.calls.shares.push(payload);return Promise.resolve();}});
 h.click('share');inClick=false;assert.equal(h.calls.shares.length,1);const payload=h.calls.shares[0];assert.deepEqual(Object.keys(payload),['files']);assert.equal(payload.files.length,1);assert.strictEqual(payload.files[0],input);assert.equal(payload.files[0].type,'application/pdf');assert.equal(payload.files[0].name,input.name);assert.deepEqual(new Uint8Array(await payload.files[0].arrayBuffer()),bytes);view.close();assert.equal(await view.ready,false);
});
test('unsafe filenames are normalized without changing bytes or inserting HTML',async t=>{
 const h=await fixture(t),input=file('../京都店:<img src=x>/2026-11-21.pdf'),view=await h.show(input);await view.ready;h.click('share');const shared=h.calls.shares[0].files[0];assert.equal(shared.name,safePDFFilename(input.name));assert.equal(h.d.querySelector('.pdf-preview-title').textContent,shared.name);assert.equal(h.d.querySelector('img'),null);assert.deepEqual(new Uint8Array(await shared.arrayBuffer()),bytes);assert.deepEqual(new Uint8Array(await input.arrayBuffer()),bytes);
});
test('PDF.js can transfer its private buffer while the share File remains complete',async t=>{
 const h=await fixture(t,{transfer:true}),input=file(),view=await h.show(input);assert.equal(await view.ready,true);await tick();assert.equal(h.calls.options[0].data.byteLength,0);assert.equal(h.calls.options[0].disableFontFace,true);assert.equal(h.calls.options[0].isEvalSupported,false);assert.equal(h.calls.options[0].useWasm,false);assert.match(h.calls.options[0].cMapUrl,/^\/public\/vendor\/pdfjs\//);assert.match(h.pdfjs.GlobalWorkerOptions.workerSrc,/pdf.worker.min.mjs$/);
 h.click('share');assert.strictEqual(h.calls.shares[0].files[0],input);assert.deepEqual(new Uint8Array(await input.arrayBuffer()),bytes);h.click('save');assert.strictEqual(h.calls.downloads[0][1],input);assert.equal(h.calls.downloads[0][2],'application/pdf');
});
test('all mobile pages exist and later pages render lazily, zoom, and release offscreen canvases',async t=>{
 const h=await fixture(t,{pages:8}),view=await h.show();await view.ready;await tick();const sheets=[...h.d.querySelectorAll('[data-pdf-page]')];assert.equal(sheets.length,8);assert.match(h.d.querySelector('.pdf-preview-status').textContent,/8/);assert.deepEqual(h.calls.pages.map(row=>row[1]),[1]);const first=sheets[0].querySelector('canvas');assert.ok(first);
 h.observers[0].emit([[sheets[0],false],[sheets[7],true]]);await tick();assert.equal(first.width,0);assert.equal(first.height,0);assert.ok(sheets[7].querySelector('canvas'));assert.deepEqual(h.calls.pages.map(row=>row[1]),[1,8]);const oldWidth=parseFloat(sheets[7].style.width);h.click('zoom-in');await tick();assert.ok(parseFloat(sheets[7].style.width)>oldWidth);const canvas=sheets[7].querySelector('canvas');assert.ok(canvas.width*canvas.height<=4000000+10000);h.click('fit');await tick();assert.equal(parseFloat(sheets[7].style.width),oldWidth);
});
test('cancelled sharing leaves the File available for retry and never triggers sharing automatically',async t=>{
 let attempt=0;const h=await fixture(t,{share:()=>++attempt===1?Promise.reject(Object.assign(new Error('cancel'),{name:'AbortError'})):Promise.resolve()}),view=await h.show();await view.ready;assert.equal(h.calls.shares.length,0);const button=h.click('share');assert.equal(button.disabled,true);await tick();assert.equal(button.disabled,false);assert.equal(h.d.querySelector('.pdf-preview-error').textContent,'');h.click('share');await tick();assert.equal(h.calls.shares.length,2);assert.strictEqual(h.calls.shares[0].files[0],h.calls.shares[1].files[0]);
});
test('unsupported file sharing stays disabled and directs the user to save the PDF',async t=>{
 const h=await fixture(t,{canShare:false}),view=await h.show();await view.ready;assert.equal(h.d.querySelector('[data-pdf-action="share"]').disabled,true);assert.match(h.d.querySelector('.pdf-preview-share-hint').textContent,/保存 PDF/);h.click('save');assert.equal(h.calls.downloads.length,1);assert.equal(h.calls.shares.length,0);assert.equal(h.calls.capabilities[0].files.length,1);
});
test('rendering failure never removes the complete shareable/downloadable PDF',async t=>{
 const h=await fixture(t,{load:()=>Promise.reject(new Error('font parser failed'))}),input=file(),view=await h.show(input);assert.equal(await view.ready,false);assert.match(h.d.querySelector('.pdf-preview-error').textContent,/仍可保存或分享完整 PDF/);assert.equal(h.d.querySelector('[data-pdf-action="share"]').disabled,false);h.click('share');h.click('save');assert.strictEqual(h.calls.shares[0].files[0],input);assert.strictEqual(h.calls.downloads[0][1],input);assert.ok(!h.d.querySelector('[data-pdf-action="retry"]').hidden);
});
test('close cancels rendering, destroys the worker, frees large canvases and restores scroll/inert/focus',async t=>{
 const h=await fixture(t,{render:()=>{}});h.d.body.style.overflow='auto';h.d.documentElement.style.overflow='scroll';const view=await h.show();await view.ready;await tick();const task=h.calls.renders[0];assert.ok(task.args.canvasContext.canvas.width>0);assert.equal(h.d.getElementById('app').hasAttribute('inert'),true);assert.equal(h.d.activeElement,h.d.querySelector('[data-pdf-action="close"]'));
 h.click('close');assert.equal(view.closed,true);assert.equal(task.task.cancelled,true);assert.equal(task.args.canvasContext.canvas.width,0);assert.equal(task.args.canvasContext.canvas.height,0);assert.ok(h.calls.destroyed.includes('task-1'));assert.equal(h.d.querySelector('.pdf-preview'),null);assert.equal(h.d.getElementById('app').hasAttribute('inert'),false);assert.equal(h.d.getElementById('already-hidden').getAttribute('aria-hidden'),'true');assert.equal(h.d.body.style.overflow,'auto');assert.equal(h.d.documentElement.style.overflow,'scroll');assert.equal(h.d.activeElement.id,'origin');await tick();assert.equal(h.d.querySelector('.pdf-preview'),null);
});
test('Escape and Tab are handled inside the dialog and browser Back closes without changing the URL',async t=>{
 const h=await fixture(t),originalURL=h.w.location.href,view=await h.show();await view.ready;const first=h.d.querySelector('[data-pdf-action="close"]'),last=h.d.querySelector('.pdf-preview-scroll');first.focus();h.d.dispatchEvent(new h.w.KeyboardEvent('keydown',{key:'Tab',shiftKey:true,bubbles:true,cancelable:true}));assert.equal(h.d.activeElement,last);h.d.dispatchEvent(new h.w.KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true}));assert.equal(h.d.activeElement,first);assert.equal(h.w.location.href,originalURL);
 h.w.history.back();await tick(30);assert.equal(view.closed,true);assert.equal(h.d.querySelector('.pdf-preview'),null);assert.equal(h.w.location.href,originalURL);const next=await h.show();await next.ready;h.d.dispatchEvent(new h.w.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));assert.equal(next.closed,true);
});

test('viewer-owned Back and close do not dispatch a business route change, but real navigation still does',async t=>{
 for(const method of ['close','back','escape','navigate']){
  const h=await fixture(t);let routeChanges=0;h.w.addEventListener('popstate',()=>routeChanges++);
  if(method==='navigate'){h.w.history.replaceState({page:'orders'},'','?page=orders');h.w.history.pushState({page:'documents'},'','?page=documents');}
  const view=await h.show();await view.ready;
  if(method==='back')h.w.history.back();else if(method==='escape')h.d.dispatchEvent(new h.w.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));else if(method==='navigate')h.w.history.go(-2);else view.close();
  await tick(30);assert.equal(view.closed,true);assert.equal(routeChanges,method==='navigate'?1:0);if(method==='navigate')assert.equal(h.w.location.search,'?page=orders');
 }
});
test('background app replacement stays inert and a detached origin receives a safe focus fallback',async t=>{
 const h=await fixture(t),view=await h.show();await view.ready;const old=h.d.getElementById('app'),newApp=h.d.createElement('main');newApp.id='app';newApp.innerHTML='<button id="new-origin">New page</button>';old.replaceWith(newApp);await tick();assert.equal(newApp.hasAttribute('inert'),true);h.d.getElementById('new-origin').focus();assert.ok(h.d.querySelector('.pdf-preview').contains(h.d.activeElement));view.close();assert.equal(newApp.hasAttribute('inert'),false);assert.equal(h.d.activeElement,newApp);
});
test('late A loading never replaces B and reopening during history close keeps the new viewer alive',async t=>{
 const first=deferred(),h=await fixture(t),a=await h.show(file('A.pdf'),{loadPDFJS:()=>first.promise}),b=await h.show(file('B.pdf'));await b.ready;assert.equal(a.closed,true);first.resolve(h.pdfjs);await tick();assert.equal(h.d.querySelectorAll('.pdf-preview').length,1);assert.equal(h.d.querySelector('.pdf-preview-title').textContent,'B.pdf');assert.equal(await a.ready,false);
 b.close();const c=await h.show(file('C.pdf'));await c.ready;await tick(30);assert.equal(c.closed,false);assert.equal(h.d.querySelector('.pdf-preview-title').textContent,'C.pdf');
});
test('retry interrupts a stuck getPage so a new document can render immediately',async t=>{
 const stuck=deferred(),h=await fixture(t,{getPage:({generation,page})=>generation===1?stuck.promise:page}),view=await h.show();await view.ready;await tick();assert.equal(h.calls.pages.length,1);h.click('retry');await tick();await tick();assert.ok(h.calls.pages.some(([generation])=>generation===2));assert.ok(h.d.querySelector('[data-pdf-page="1"] canvas'));assert.ok(h.calls.destroyed.includes('task-1'));
 const late={cleanup(){h.calls.cleaned.push(['late',1]);}};stuck.resolve(late);await tick();assert.ok(h.calls.cleaned.some(([generation])=>generation==='late'));assert.equal(h.d.querySelectorAll('[data-pdf-page="1"] canvas').length,1);
});
test('zoom interrupts a stuck page request and does not wait for the old request to resolve',async t=>{
 const stuck=deferred();let count=0;const h=await fixture(t,{getPage:({page})=>++count===1?stuck.promise:page}),view=await h.show();await view.ready;await tick();h.click('zoom-in');await tick();assert.ok(count>=2);assert.ok(h.d.querySelector('[data-pdf-page="1"] canvas'));assert.equal(h.d.querySelector('.pdf-preview-scale').textContent,'125%');
});

test('a page arriving after close is cleaned without creating a canvas or restoring the viewer',async t=>{
 const pending=deferred(),h=await fixture(t,{getPage:()=>pending.promise}),view=await h.show();await view.ready;await tick();view.close();let cleaned=0;pending.resolve({cleanup(){cleaned++;},getViewport(){throw new Error('closed page must not render');}});await tick();assert.equal(cleaned,1);assert.equal(h.calls.renders.length,0);assert.equal(h.d.querySelector('.pdf-preview'),null);assert.ok(h.calls.destroyed.includes('task-1'));
});
test('share errors clear busy state, reject double taps and retain the same one-file payload for retry',async t=>{
 const pending=deferred();let count=0;const h=await fixture(t,{share:()=>++count===1?pending.promise:Promise.resolve()}),input=file(),view=await h.show(input);await view.ready;const share=h.click('share');share.click();assert.equal(h.calls.shares.length,1);pending.reject(Object.assign(new Error('not allowed'),{name:'NotAllowedError'}));await tick();assert.equal(share.disabled,false);assert.match(h.d.querySelector('.pdf-preview-error').textContent,/重试或保存 PDF/);h.click('share');await tick();assert.equal(h.calls.shares.length,2);assert.strictEqual(h.calls.shares[1].files[0],input);assert.deepEqual(Object.keys(h.calls.shares[1]),['files']);assert.equal(h.d.querySelector('.pdf-preview-error').textContent,'');
});
