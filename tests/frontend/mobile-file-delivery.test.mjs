import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {JSDOM} from 'jsdom';
import {PDFDocument} from 'pdf-lib';
import {pdfFile} from '../../src/ui/file-delivery.js';
const bundle=(await build({entryPoints:['src/ui/file-delivery.js'],bundle:true,write:false,format:'iife',globalName:'Files'})).outputFiles[0].text;
async function fixture(t){
 const dom=new JSDOM('<div id="overlay"></div>',{url:'https://test.local',runScripts:'outside-only'}),w=dom.window;t.after(()=>w.close());w.File=File;w.Blob=Blob;w.TextDecoder=TextDecoder;w.eval(bundle);
 const doc=await PDFDocument.create();doc.addPage().drawText('Delivery note 123');const bytes=await doc.save();
 const calls=[],downloads=[];Object.defineProperty(w.navigator,'canShare',{value:({files})=>files.every(f=>['application/pdf','image/jpeg'].includes(f.type))});Object.defineProperty(w.navigator,'share',{writable:true,value:args=>{calls.push(args);return Promise.resolve();}});
 const api=w.Files.createFileDelivery({escape:v=>String(v).replaceAll('<','&lt;'),button:(name,action,kind,extra='')=>`<button data-action="${action}" ${extra}>${name}</button>`,modal:(title,body,footer)=>{w.document.querySelector('#overlay').innerHTML=body+footer;},download:(...args)=>downloads.push(args)});
 return {w,api,bytes,calls,downloads,file:pdfFile('测试纳品书.pdf',bytes)};
}
test('share hands off complete PDF bytes only on a fresh click; cancel retains file for retry',async t=>{
 const h=await fixture(t);assert.equal(h.api.present([h.file]),true);assert.equal(h.calls.length,0);
 const button=h.w.document.querySelector('[data-action="file-delivery-share"]');const sharing=h.api.handleAction('file-delivery-share',button);
 assert.equal(h.calls.length,1,'native share is called synchronously before the handler yields');await sharing;
 const sent=h.calls[0];assert.deepEqual(Object.keys(sent),['files']);assert.equal(sent.files[0].type,'application/pdf');assert.deepEqual(new Uint8Array(await sent.files[0].arrayBuffer()),h.bytes);assert.equal((await PDFDocument.load(await sent.files[0].arrayBuffer())).getPageCount(),1);
 h.w.navigator.share=()=>Promise.reject(new DOMException('Cancelled','AbortError'));await h.api.handleAction('file-delivery-share',button);assert.equal(h.w.document.querySelector('[role="alert"]').textContent,'');assert.equal(button.disabled,false);
 await h.api.handleAction('file-delivery-download',button);assert.strictEqual(h.downloads[0][1],h.file);
});
test('split shares PDFs rather than an empty preview or ZIP; download retains archive',async t=>{
 const h=await fixture(t),other=pdfFile('饮品.pdf',h.bytes),zip=new File(['archive'],'notes.zip',{type:'application/zip'});h.api.present([h.file,other],zip);
 const button=h.w.document.querySelector('[data-action="file-delivery-share"]');await h.api.handleAction('file-delivery-share',button);assert.equal(h.calls[0].files.length,2);assert.ok(h.calls[0].files.every(f=>f.size===h.bytes.length));
 await h.api.handleAction('file-delivery-download',button);assert.strictEqual(h.downloads[0][1],zip);
});
test('empty and truncated PDFs are rejected before sharing',()=>{
 assert.throws(()=>pdfFile('x.pdf',new Uint8Array()),/不完整/);assert.throws(()=>pdfFile('x.pdf',new TextEncoder().encode('%PDF-'+ 'x'.repeat(200))),/不完整/);
});
test('download link is attached and its URL remains available to mobile preview',async t=>{
 const h=await fixture(t),timers=[],revoked=[];h.w.URL.createObjectURL=()=> 'blob:complete-pdf';h.w.URL.revokeObjectURL=url=>revoked.push(url);h.w.setTimeout=(callback,ms)=>timers.push({callback,ms});let clicked=false;
 h.w.HTMLAnchorElement.prototype.click=function(){assert.equal(this.isConnected,true);assert.equal(this.download,'note.pdf');clicked=true;};
 h.w.Files.downloadFile('note.pdf',h.file,'application/pdf');assert.equal(clicked,true);assert.equal(revoked.length,0);assert.ok(timers[0].ms>=15*60*1000);timers[0].callback();assert.deepEqual(revoked,['blob:complete-pdf']);
});

test('individual PDF sharing sends exactly the selected file',async t=>{
 const h=await fixture(t),other=pdfFile('饮品.pdf',h.bytes);h.api.present([h.file,other],new File(['zip'],'files.zip'));
 await h.api.handleAction('file-delivery-share-one',h.w.document.querySelector('[data-action="file-delivery-share-one"][data-file-index="1"]'));assert.equal(h.calls[0].files.length,1);assert.strictEqual(h.calls[0].files[0],other);
});


test('direct PDF opening navigates the current tab without a download or intermediate dialog',async t=>{
 const h=await fixture(t),timers=[],revoked=[];h.w.URL.createObjectURL=()=> 'blob:direct-pdf';h.w.URL.revokeObjectURL=url=>revoked.push(url);h.w.setTimeout=(callback,ms)=>timers.push({callback,ms});let clicked=false;
 h.w.HTMLAnchorElement.prototype.click=function(){assert.equal(this.isConnected,true);assert.equal(this.href,'blob:direct-pdf');assert.equal(this.target,'_self');assert.equal(this.hasAttribute('download'),false);clicked=true;};
 h.w.Files.openPDFFile(h.file);assert.equal(clicked,true);assert.equal(h.w.document.querySelector('#overlay').textContent,'');assert.equal(h.calls.length,0);assert.equal(revoked.length,0);assert.ok(timers[0].ms>=15*60*1000);
 assert.throws(()=>h.w.Files.openPDFFile(new File([], 'empty.pdf',{type:'application/pdf'})),/不完整/);
});
