import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {JSDOM} from 'jsdom';
import {PDFDocument} from 'pdf-lib';
import {pdfFile} from '../../src/ui/file-delivery.js';
const bundle=(await build({entryPoints:['src/ui/file-delivery.js'],bundle:true,write:false,format:'iife',globalName:'Files',plugins:[{name:'preview-probe',setup(b){b.onResolve({filter:/pdf-preview\.js$/},()=>({path:'preview',namespace:'probe'}));b.onLoad({filter:/.*/,namespace:'probe'},()=>({contents:'export async function showPDFPreview(file,options){globalThis.previewCalls.push({file,options});}',loader:'js'}));}}]})).outputFiles[0].text;
async function fixture(t){
 const dom=new JSDOM('<div id="overlay"></div>',{url:'https://test.local',runScripts:'outside-only'}),w=dom.window;t.after(()=>w.close());w.File=File;w.Blob=Blob;w.TextDecoder=TextDecoder;w.TextEncoder=TextEncoder;w.previewCalls=[];w.eval(bundle);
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
test('split notes offer individual PDF sharing and keep ZIP strictly for downloading',async t=>{
 const h=await fixture(t),other=pdfFile('饮品.pdf',h.bytes),zip=new File(['archive'],'notes.zip',{type:'application/zip'});h.api.present([h.file,other],zip);
 assert.equal(h.w.document.querySelector('[data-action="file-delivery-share"]'),null);
 const button=h.w.document.querySelector('[data-action="file-delivery-share-one"]');await h.api.handleAction('file-delivery-share-one',button);assert.equal(h.calls[0].files.length,1);assert.equal(h.calls[0].files[0].size,h.bytes.length);
 await h.api.handleAction('file-delivery-share',button);assert.equal(h.calls.length,1,'no multi-file share through a stale action');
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

test('same-name split PDFs remain identifiable by their group and share only the selected complete file',async t=>{
 const h=await fixture(t),first=pdfFile('合成门店_2026-11-23.pdf',h.bytes),second=pdfFile('合成门店_2026-11-23.pdf',h.bytes);
 h.api.present([first,second],new File(['zip'],'合成门店_2026-11-23.zip',{type:'application/zip'}),['饮品','其他商品']);
 const labels=[...h.w.document.querySelectorAll('.file-delivery-row strong')].map(node=>node.textContent);assert.deepEqual(labels,['饮品','其他商品']);
 await h.api.handleAction('file-delivery-share-one',h.w.document.querySelector('[data-action="file-delivery-share-one"][data-file-index="1"]'));
 assert.deepEqual(Object.keys(h.calls[0]),['files']);assert.equal(h.calls[0].files.length,1);assert.strictEqual(h.calls[0].files[0],second);assert.equal(h.calls[0].files[0].name,'合成门店_2026-11-23.pdf');assert.deepEqual(new Uint8Array(await h.calls[0].files[0].arrayBuffer()),h.bytes);
});


test('direct PDF opening hands a complete named File to the in-app viewer without native PDF navigation or auto-share',async t=>{
 const h=await fixture(t);let navigated=false;
 h.w.HTMLAnchorElement.prototype.click=function(){navigated=true;};
 h.w.fetch=()=>{throw Error('preview must not fetch or upload the completed file');};
 await h.w.Files.openPDFFile(h.file);
 assert.equal(navigated,false);assert.equal(h.w.previewCalls.length,1);assert.equal(h.calls.length,0);
 const file=h.w.previewCalls[0].file;assert.equal(file.name,h.file.name);assert.equal(file.type,'application/pdf');
 assert.deepEqual(new Uint8Array(await file.arrayBuffer()),h.bytes);assert.equal((await PDFDocument.load(await file.arrayBuffer())).getPageCount(),1);
 assert.equal(typeof h.w.previewCalls[0].options.download,'function');
 assert.throws(()=>h.w.Files.openPDFFile(new File([], 'empty.pdf',{type:'application/pdf'})),/不完整/);
 await assert.rejects(h.w.Files.openPDFFile(new File(['%PDF-failed'],'bad.pdf',{type:'application/pdf'})),/不完整/);
 assert.equal(h.w.previewCalls.length,1);
});

test('a slower earlier export cannot replace the last requested PDF preview',async t=>{
 const h=await fixture(t);let finish;
 const older={name:'older.pdf',type:'application/pdf',size:h.bytes.length,arrayBuffer:()=>new Promise(resolve=>{finish=resolve;})};
 const pending=h.w.Files.openPDFFile(older);await h.w.Files.openPDFFile(h.file);
 finish(h.bytes.buffer.slice(h.bytes.byteOffset,h.bytes.byteOffset+h.bytes.byteLength));await pending;
 assert.equal(h.w.previewCalls.length,1);assert.equal(h.w.previewCalls[0].file.name,h.file.name);
});

test('legacy authenticated preparation still verifies bytes but preview never hands its URL to a native viewer',async t=>{
 const h=await fixture(t),requests=[],url='/api/document-files/11111111-1111-4111-8111-111111111111/'+encodeURIComponent(h.file.name);
 h.w.fetch=async(path,options)=>{requests.push({path,options});return options.method==='POST'?Response.json({url},{status:201}):new Response(null,{headers:{'Content-Type':'application/pdf','Content-Length':String(h.file.size)}});};
 const result=await h.w.Files.prepareAuthenticatedPDFFile(h.file,{storeId:'s1'});assert.equal(result.url,url);assert.strictEqual(requests[0].options.body,h.file);assert.equal(requests[0].options.headers['X-Document-Filename'],encodeURIComponent(h.file.name));assert.equal(requests[1].options.method,'HEAD');
 let opened='';h.w.HTMLAnchorElement.prototype.click=function(){opened=this.getAttribute('href');};await h.w.Files.openPDFFile(h.file,result);assert.equal(opened,'');assert.equal(h.calls.length,0);assert.equal(h.w.previewCalls.length,1);assert.equal(h.w.previewCalls[0].file.name,h.file.name);
 h.w.fetch=async()=>Response.json({url:'https://public.invalid/file.pdf'},{status:201});await assert.rejects(h.w.Files.prepareAuthenticatedPDFFile(h.file,{storeId:'s1'}),/文件地址无效/);
});
test('a storage/network failure keeps the completed file available and cannot navigate to an HTML error',async t=>{
 const h=await fixture(t),url='/api/document-files/11111111-1111-4111-8111-111111111111/test.pdf';let calls=0;
 h.w.fetch=async()=>++calls===1?Response.json({url},{status:201}):new Response('<html>error</html>',{status:503,headers:{'Content-Type':'text/html'}});
 await assert.rejects(h.w.Files.prepareAuthenticatedPDFFile(h.file,{storeId:'s1'}),/暂未就绪/);assert.equal((await PDFDocument.load(await h.file.arrayBuffer())).getPageCount(),1);
 assert.throws(()=>h.w.Files.openPDFFile(h.file,{url:'https://public.invalid/file.pdf'}),/地址无效/);
});
test('long, invalid and Unicode names preserve PDF extension and split group identity',async t=>{
 const h=await fixture(t),base='长门店'.repeat(100);
 const a=h.w.Files.pdfFile(base+'_o1_饮品.pdf',h.bytes),b=h.w.Files.pdfFile(base+'_o1_其他商品.pdf',h.bytes);
 assert.notEqual(a.name,b.name);assert.ok(a.name.endsWith('饮品.pdf'));assert.ok(b.name.endsWith('其他商品.pdf'));assert.ok(Array.from(a.name).length<=174);
 assert.ok(new TextEncoder().encode(a.name).length<=240);assert.ok(new TextEncoder().encode(b.name).length<=240);
 assert.equal(h.w.Files.pdfFile('坏/name\n.pdf',h.bytes).name,'坏_name_.pdf');
});
