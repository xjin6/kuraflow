import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {JSDOM} from 'jsdom';
const bundle=(await build({entryPoints:['src/ui/pdf-print.js'],bundle:true,write:false,format:'iife',globalName:'Print'})).outputFiles[0].text;
function setup(t,{blocked=false}={}){
 const main=new JSDOM('',{url:'https://print.test',runScripts:'outside-only'}),popup=new JSDOM('',{url:'https://print.test',runScripts:'outside-only'}),w=main.window,p=popup.window;
 t.after(()=>{p.dispatchEvent(new p.Event('pagehide'));main.window.close();popup.window.close();});let printed=0,closed=0,revoked=[];p.closed=false;p.focus=()=>{};p.print=()=>printed++;p.close=()=>{closed++;p.closed=true;};w.open=()=>blocked?null:p;w.TextEncoder=TextEncoder;w.eval(bundle);
 w.URL.createObjectURL=()=>`blob:page-${Math.random()}`;w.URL.revokeObjectURL=url=>revoked.push(url);
 w.HTMLCanvasElement.prototype.getContext=()=>({});w.HTMLCanvasElement.prototype.toBlob=callback=>callback(new Blob(['image']));
 Object.defineProperty(p.HTMLImageElement.prototype,'src',{set(){queueMicrotask(()=>this.onload?.());}});
 const calls=[];const renderer={GlobalWorkerOptions:{},getDocument:({data})=>{calls.push(Array.from(data));return {promise:Promise.resolve({numPages:1,getPage:async()=>({getViewport:()=>({width:840,height:595}),render:()=>({promise:Promise.resolve(),cancel(){}}),cleanup(){}})}),destroy:async()=>{}};}};
 return {w,p,renderer,calls,printed:()=>printed,closed:()=>closed,revoked};
}
test('prepared PDFs render all pages before printing and offer a permanent close/print action',async t=>{
 const h=setup(t),job=h.w.Print.openPDFPrintWindow({loadRenderer:async()=>h.renderer});
 assert.match(h.p.document.body.textContent,/正在准备打印/);assert.equal(h.p.document.querySelectorAll('button')[1].disabled,true);
 await job.show([new Uint8Array([1,2]),new Uint8Array([3,4])]);assert.deepEqual(h.calls,[[1,2],[3,4]]);assert.equal(h.p.document.querySelectorAll('.page').length,2);assert.equal(h.printed(),1);
 h.p.dispatchEvent(new h.p.Event('afterprint'));assert.match(h.p.document.body.textContent,/可再次打印或关闭/);
 h.p.document.querySelectorAll('button')[1].click();assert.equal(h.printed(),2);h.p.document.querySelectorAll('button')[2].click();assert.equal(h.closed(),1);assert.equal(h.revoked.length,2);
});
test('a failed second PDF exposes no partial pages and can retry the same bytes',async t=>{
 const h=setup(t);let calls=0;const get=h.renderer.getDocument;h.renderer.getDocument=input=>++calls===2?{promise:Promise.reject(new Error('second PDF failed')),destroy:async()=>{}}:get(input);
 const job=h.w.Print.openPDFPrintWindow({loadRenderer:async()=>h.renderer});await assert.rejects(job.show([new Uint8Array([1]),new Uint8Array([2])]),/second PDF failed/);
 assert.equal(h.printed(),0);assert.equal(h.p.document.querySelectorAll('.page').length,0);assert.equal(h.p.document.querySelector('button').hidden,false);
 h.p.document.querySelector('button').click();await new Promise(r=>setTimeout(r,20));assert.equal(h.p.document.querySelectorAll('.page').length,2);assert.equal(h.printed(),1);
});
test('blocked popups and timed out rendering fail specifically while close remains usable',async t=>{
 const blocked=setup(t,{blocked:true});assert.throws(()=>blocked.w.Print.openPDFPrintWindow(),/打印窗口被拦截/);
 const h=setup(t),job=h.w.Print.openPDFPrintWindow({loadRenderer:()=>new Promise(()=>{}),timeoutMs:10});await job.show([new Uint8Array([1])]);assert.match(h.p.document.body.textContent,/打印准备超时/);assert.equal(h.p.document.querySelectorAll('button')[2].disabled,false);assert.equal(h.printed(),0);
 h.p.document.querySelectorAll('button')[2].click();assert.equal(h.closed(),1);
});

test('print-to-PDF uses the same recipient and delivery-date filename stem',async t=>{
 const h=setup(t),job=h.w.Print.openPDFPrintWindow({filename:'测试/门店_2026-11-03.pdf',loadRenderer:async()=>h.renderer});assert.equal(h.p.document.title,'测试_门店_2026-11-03');await job.show([new Uint8Array([1,2])]);assert.equal(h.p.document.title,'测试_门店_2026-11-03');
});
