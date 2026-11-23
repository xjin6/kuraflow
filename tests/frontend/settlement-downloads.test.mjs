import {PDFDocument} from 'pdf-lib';
const fixtureDoc=await PDFDocument.create();fixtureDoc.addPage();const fixturePDF=await fixtureDoc.save();
import test from 'node:test';import assert from 'node:assert/strict';import {build} from 'esbuild';import {JSDOM} from 'jsdom';import {unzipSync} from 'fflate';
const bundle=(await build({entryPoints:['src/features/settlement/settlement-ui.js'],bundle:true,write:false,format:'iife',globalName:'Settlement',logLevel:'silent',plugins:[{name:'pdf-probe',setup(b){b.onResolve({filter:/\/order-pdf\.js$/},()=>({path:'pdf-probe',namespace:'probe'}));b.onLoad({filter:/.*/,namespace:'probe'},()=>({contents:"export async function createOrderPDF(record){globalThis.pdfCalls.push(record);if(globalThis.failAt===globalThis.pdfCalls.length)throw Error('render failed');return new Uint8Array(globalThis.pdfFixture);}",loader:'js'}));}}]})).outputFiles[0].text;
function setup(t,{role='admin',failAt=0,blocked=false,forbidFilePreparation=false,activeIssuer={name:'授权开票方'}}={}){const dom=new JSDOM('<button id="download">导出</button>',{url:'https://download.test',runScripts:'outside-only'});t.after(()=>dom.window.close());const w=dom.window;w.TextDecoder=TextDecoder;w.TextEncoder=TextEncoder;w.File=File;w.Blob=Blob;w.pdfFixture=Array.from(fixturePDF);w.pdfCalls=[];w.failAt=failAt;w.eval(bundle);const downloads=[],prints=[],failures=[],openedFiles=[],forbiddenCalls=[],printOptions=[];let profiles=0,opened=0;
 const forbid=kind=>(...args)=>{forbiddenCalls.push({kind,args});throw new Error('Viewing must not call '+kind);};if(forbidFilePreparation)w.fetch=forbid('fetch/upload');
 const api=w.Settlement.createSettlementUI({model:{state:{}},ui:{role},company:{name:'备用'},activeStore:()=>({id:'s1'}),...(forbidFilePreparation?{preparePDFFile:forbid('preparePDFFile')}:{}),getDocumentProfile:async()=>{profiles++;return {issuer:activeIssuer};},openPrintWindow:options=>{printOptions.push(options);opened++;if(blocked)throw Error('popup blocked');return {show:async bytes=>prints.push(bytes),fail:error=>failures.push(error.message)};},openPDFFile:file=>openedFiles.push(file),download:(...args)=>downloads.push(args),toast:()=>{}});
 return {api,w,el:w.document.querySelector('button'),downloads,prints,failures,openedFiles,forbiddenCalls,printOptions,opened:()=>opened,profiles:()=>profiles};}
const entry=(kind,storeId='s1')=>({kind,label:kind==='beverages'?'饮品':'其他商品',record:{store:{id:storeId,name:'测试/门店'},order:{deliveryDate:'2026-11-03'},id:'o1',issuer:{},lines:[]}});
test('two notes keep the same short PDF name in distinct archive directories',async t=>{const h=setup(t);await h.api.exportRecords([entry('beverages'),entry('other')],h.el);assert.equal(h.downloads.length,1);assert.equal(h.downloads[0][2],'application/zip');const files=unzipSync(h.downloads[0][1]);assert.equal(Object.keys(files).length,2);assert.deepEqual(Object.keys(files).sort(),['beverages/测试_门店_2026-11-03.pdf','other/测试_门店_2026-11-03.pdf']);assert.equal(h.downloads[0][0],'测试_门店_2026-11-03.zip');assert.equal(h.profiles(),1);assert.equal(h.w.pdfCalls[1].issuer.name,'授权开票方');assert.equal(h.el.disabled,false);});
test('failure in the second PDF downloads no partial archive and restores the action',async t=>{const h=setup(t,{failAt:2});await assert.rejects(h.api.exportRecords([entry('beverages'),entry('other')],h.el),/render failed/);assert.equal(h.downloads.length,0);assert.equal(h.el.disabled,false);assert.equal(h.el.textContent,'导出');});
test('one populated group downloads a PDF directly; store access is checked before generation',async t=>{const h=setup(t,{role:'client'});await assert.rejects(h.api.exportRecords([entry('beverages'),entry('other','s2')],h.el),/无法查看/);assert.equal(h.profiles(),0);await h.api.exportRecords([entry('beverages')],h.el);assert.equal(h.downloads.length,1);assert.equal(h.downloads[0][2],'application/pdf');});
test('print opens synchronously and prepares both original PDF records with the authorized issuer',async t=>{
 const h=setup(t),promise=h.api.printRecords([entry('beverages'),entry('other')],h.el);
 assert.equal(h.opened(),1);assert.equal(h.printOptions[0].filename,'测试/门店_2026-11-03.pdf');await promise;assert.equal(h.profiles(),1);assert.equal(h.prints[0].length,2);
 assert.equal(h.w.pdfCalls[0].issuer.name,'授权开票方');assert.equal(h.downloads.length,0);assert.equal(h.el.disabled,false);
});
test('failed printing renders no partial document and restores the action',async t=>{
 const h=setup(t,{failAt:2});await assert.rejects(h.api.printRecords([entry('beverages'),entry('other')],h.el),/render failed/);
 assert.equal(h.prints.length,0);assert.deepEqual(h.failures,['render failed']);assert.equal(h.el.disabled,false);
});
test('printing respects store boundaries and a blocked popup performs no generation',async t=>{
 const h=setup(t,{role:'client'});await assert.rejects(h.api.printRecords([entry('beverages','s2')],h.el),/无法查看/);assert.equal(h.opened(),0);
 const blocked=setup(t,{blocked:true});await assert.rejects(blocked.api.printRecords([entry('beverages')],blocked.el),/popup blocked/);assert.equal(blocked.profiles(),0);assert.equal(blocked.w.pdfCalls.length,0);assert.equal(blocked.el.disabled,false);
});

for(const role of ['admin','client'])test(role+' opens a completed order PDF directly without download or share prompts',async t=>{
 const h=setup(t,{role});await h.api.exportRecord(entry('general').record,h.el,'合并纳品书.pdf');assert.equal(h.openedFiles.length,1);assert.equal(h.openedFiles[0].name,'测试_门店_2026-11-03.pdf');assert.equal(h.openedFiles[0].type,'application/pdf');assert.equal((await PDFDocument.load(await h.openedFiles[0].arrayBuffer())).getPageCount(),1);assert.equal(h.downloads.length,0);assert.equal(h.el.disabled,false);
});
test('direct preview combines both split notes only after all PDF generation succeeds',async t=>{
 const h=setup(t);await h.api.exportRecords([entry('beverages'),entry('other')],h.el,{open:true});assert.equal(h.openedFiles.length,1);assert.equal((await PDFDocument.load(await h.openedFiles[0].arrayBuffer())).getPageCount(),2);assert.equal(h.downloads.length,0);
 const failed=setup(t,{failAt:2});await assert.rejects(failed.api.exportRecords([entry('beverages'),entry('other')],failed.el,{open:true}),/render failed/);assert.equal(failed.openedFiles.length,0);assert.equal(failed.el.disabled,false);
});
test('direct order preview enforces store scope and restores action after generation errors',async t=>{
 const h=setup(t,{role:'client'});await assert.rejects(h.api.exportRecord(entry('general','s2').record,h.el),/无法查看/);assert.equal(h.openedFiles.length,0);assert.equal(h.profiles(),0);
 const failed=setup(t,{failAt:1});await assert.rejects(failed.api.exportRecord(entry('general').record,failed.el),/render failed/);assert.equal(failed.openedFiles.length,0);assert.equal(failed.el.disabled,false);assert.equal(failed.el.textContent,'导出');
});

function formSetup(t,{role='admin',owner=true}={}){
 const dom=new JSDOM('<div id="overlay"></div>',{url:'https://download.test',runScripts:'outside-only'});t.after(()=>dom.window.close());const w=dom.window;w.eval(bundle);const saved=[],notes=[];
 const order={id:'o1',storeId:'s1',deliveryDate:'2026-11-20',stage:'packing',editVersion:7,items:[],documentNote:'客户第一行\n客户第二行',note:'订货备注',packingNote:'内部不能公开'},model={state:{settings:{},orders:[order]},getStore:()=>({id:'s1',name:'合成门店'}),getProduct:()=>({})};
 const api=w.Settlement.createSettlementUI({model,ui:{role},money:value=>'¥'+value,icon:()=>'',company:{name:'合成发行方'},activeStore:()=>({id:'s1'}),escape:v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;'),button:(text,action,kind,extra='')=>`<button data-action="${action}" ${extra}>${text}</button>`,modal:(title,body,footer,id)=>{w.document.getElementById('overlay').innerHTML=`<form id="${id}">${body}${footer}</form>`;},canEditDocumentProfile:()=>owner&&role==='admin',canEditDocumentNote:()=>role==='admin',getDocumentProfile:async()=>({version:4,issuer:{name:'合成发行方',registrationNumber:'',sealUrl:'/api/images/11111111-1111-4111-8111-111111111111'}}),saveDocumentProfile:async body=>{saved.push(body);return {version:5,issuer:body.issuer};},saveDocumentNote:async(...args)=>notes.push(args),closeOverlay:()=>{},render:()=>{},toast:()=>{}});
 return {api,w,saved,notes,order};
}
test('issuer form keeps blank registration values and submits the loaded revision with the existing protected seal',async t=>{
 const h=formSetup(t);await h.api.handleAction('document-profile',{});const form=h.w.document.querySelector('form');assert.equal(form.elements.registrationNumber.value,'');form.elements.registrationNumber.value='ｔ１２３４５６７８９０１２３';await h.api.handleSubmit(form);assert.equal(h.saved[0].version,4);assert.equal(h.saved[0].issuer.registrationNumber,'T1234567890123');assert.match(h.saved[0].issuer.sealUrl,/^\/api\/images\//);
 const member=formSetup(t,{owner:false});await assert.rejects(member.api.handleAction('document-profile',{}),/仅管理端负责人/);assert.equal(member.w.document.querySelector('form'),null);
});
test('public note editing preserves newlines and forwards the order edit version without copying internal remarks',async t=>{
 const h=formSetup(t);h.api.showDocumentNote('o1');const form=h.w.document.querySelector('form');assert.equal(form.elements.documentNote.value,'客户第一行\n客户第二行');assert.doesNotMatch(form.textContent,/内部不能公开/);form.elements.documentNote.value='本次交付\n剩余手工核对';await h.api.handleSubmit(form);assert.deepEqual(h.notes,[['o1','本次交付\n剩余手工核对',7]]);assert.equal(h.order.documentNote,'客户第一行\n客户第二行','only the persistence callback changes saved data');
 const store=formSetup(t,{role:'client'});assert.throws(()=>store.api.showDocumentNote('o1'),/无权修改/);
});

test('saved issuer snapshots are used for viewing and printing even after the current profile changes',async t=>{
 const h=setup(t),value=entry('general');value.record.order.documentIssuer={version:3,issuer:{name:'保存时发行方',registrationNumber:'T1234567890123'}};
 await h.api.exportRecord(value.record,h.el);assert.equal(h.profiles(),0);assert.equal(h.w.pdfCalls[0].issuer.name,'保存时发行方');
 await h.api.printRecords([value],h.el);assert.equal(h.profiles(),0);assert.equal(h.w.pdfCalls[1].issuer.registrationNumber,'T1234567890123');
});

test('reissuing a blank-number snapshot uses only the same company registration across preview, split download and print', async t => {
 const activeIssuer={name:'株式会社 テスト',registrationNumber:'T0000000000001',address:'移転後',representative:'新代表'};
 const h=setup(t,{role:'client',activeIssuer});
 const entries=[entry('beverages'),entry('other')];
 const snapshot={version:1,issuer:{name:'株式会社テスト',address:'旧住所',representative:'旧代表',registrationNumber:''}};
 for(const value of entries)value.record.order.documentIssuer=structuredClone(snapshot);
 await h.api.exportRecord(entries[0].record,h.el);
 await h.api.exportRecords(entries,h.el);
 await h.api.printRecords(entries,h.el);
 assert.equal(h.profiles(),3);
 assert.equal(h.w.pdfCalls.length,5);
 for(const record of h.w.pdfCalls){
   assert.deepEqual({...record.issuer},{...snapshot.issuer,registrationNumber:activeIssuer.registrationNumber});
   assert.deepEqual(record.order.documentIssuer,snapshot);
 }
});

test('old orders with no snapshot use the authenticated profile, while a different historical issuer cannot inherit its number', async t => {
 const h=setup(t,{activeIssuer:{name:'新法人',registrationNumber:'T0000000000002'}});
 const legacy=entry('general').record;
 await h.api.exportRecord(legacy,h.el);
 assert.equal(h.w.pdfCalls[0].issuer.registrationNumber,'T0000000000002');
 await h.api.exportRecord({...legacy,order:{...legacy.order,documentIssuer:{issuer:{name:'旧法人'}}}},h.el);
 assert.equal(h.w.pdfCalls[1].issuer.name,'旧法人');
 assert.equal(h.w.pdfCalls[1].issuer.registrationNumber,undefined);
});
test('app-level disabled submit buttons do not suppress a new public-note save',async t=>{
 const h=formSetup(t);h.api.showDocumentNote('o1');const form=h.w.document.querySelector('form');form.querySelector('[type="submit"]').disabled=true;await h.api.handleSubmit(form);assert.equal(h.notes.length,1);assert.equal(form.dataset.documentSaving,undefined);
});

test('issuer conflicts stop single, split and print actions before preparation or opening a window',async t=>{
 const h=setup(t),value=entry('general');value.record.issuerConflict=true;
 await assert.rejects(h.api.exportRecord(value.record,h.el),/发行资料不同/);await assert.rejects(h.api.exportRecords([value,entry('other')],h.el,{open:true}),/发行资料不同/);await assert.rejects(h.api.printRecords([value],h.el),/发行资料不同/);
 assert.equal(h.profiles(),0);assert.equal(h.w.pdfCalls.length,0);assert.equal(h.opened(),0);assert.equal(h.openedFiles.length,0);
});


test('split order settlement detail shows each generated note receivable instead of rounding the combined order',async t=>{
 const h=formSetup(t);h.order.documentRoundingPolicy='jpy-document-half-up-v1';h.order.entrySource={documentTemplate:'beverage-split'};h.order.items=['饮品','肉类'].map((category,index)=>({productId:'p'+index,productName:'Synthetic '+index,category,qty:1,unit:'袋',price:100.5,taxBasis:'exclusive',taxRate:0}));
 await h.api.handleAction('settlement-detail',{dataset:{id:'o1'}});const rows=[...h.w.document.querySelectorAll('.settlement-totals > div')];const amounts=rows.filter(row=>row.querySelector('dt').textContent.includes('纳品书应收')&&row.querySelector('dt').textContent!=='纳品书应收合计');assert.equal(amounts.length,2);assert.ok(amounts.every(row=>row.querySelector('dd').textContent==='¥101'));assert.match(h.w.document.body.textContent,/含税货品金额¥201/);assert.match(h.w.document.body.textContent,/纳品书应收合计¥202/);
});


test('mixed rounding policy blocks every file action before preparation',async t=>{
 const h=setup(t),value=entry('general');value.record.roundingPolicyConflict=true;
 await assert.rejects(h.api.exportRecord(value.record,h.el),/原单取整规则不同/);await assert.rejects(h.api.exportRecords([value,entry('other')],h.el,{open:true}),/原单取整规则不同/);await assert.rejects(h.api.printRecords([value],h.el),/原单取整规则不同/);assert.equal(h.profiles(),0);assert.equal(h.w.pdfCalls.length,0);assert.equal(h.opened(),0);
});


test('all viewing routes hand a complete named File to the preview without preparation or upload',async t=>{
 const scenarios=[
  {label:'management single',role:'admin',method:'record',pages:1},
  {label:'store single',role:'client',method:'record',pages:1},
  {label:'store single-entry collection',role:'client',method:'records',pages:1},
  {label:'management split collection',role:'admin',method:'records',pages:2},
  {label:'store split collection',role:'client',method:'records',pages:2},
  {label:'daily merged record',role:'admin',method:'record',pages:1,daily:true},
  {label:'daily merged split collection',role:'admin',method:'records',pages:2,daily:true},
 ];
 for(const scenario of scenarios)await t.test(scenario.label,async sub=>{
  const makeEntries=()=>{
   const entries=scenario.pages===2?[entry('beverages'),entry('other')]:[entry('general')];
   if(scenario.daily)for(const {record} of entries){record.id='daily:s1:2026-11-03';record.aggregation={kind:'store-day',day:'2026-11-03',count:2,orderIds:['source-a','source-b']};}
   return entries;
  };
  const view=(h)=>{const entries=makeEntries();return scenario.method==='record'?h.api.exportRecord(entries[0].record,h.el,'',{open:true}):h.api.exportRecords(entries,h.el,{open:true});};
  const h=setup(sub,{role:scenario.role,forbidFilePreparation:true});await view(h);
  assert.deepEqual(h.forbiddenCalls,[],'viewing must not prepare, upload or request a PDF URL');assert.equal(h.openedFiles.length,1);
  const file=h.openedFiles[0];assert.ok(file instanceof File);assert.equal(file.type,'application/pdf');assert.ok(file.size>100);assert.ok(file.name.endsWith('.pdf'));assert.match(file.name,/2026-11-03/);assert.doesNotMatch(file.name,/[\\/:*?"<>|]/);
  assert.equal(file.name,'测试_门店_2026-11-03.pdf');
  const bytes=new Uint8Array(await file.arrayBuffer());assert.equal((await PDFDocument.load(bytes)).getPageCount(),scenario.pages);
  if(scenario.pages===1)assert.deepEqual(bytes,fixturePDF,'the preview receives the complete generated bytes');
  assert.equal(h.downloads.length,0);assert.equal(h.el.disabled,false);
  const failed=setup(sub,{role:scenario.role,failAt:scenario.pages,forbidFilePreparation:true});await assert.rejects(view(failed),/render failed/);
  assert.deepEqual(failed.forbiddenCalls,[]);assert.equal(failed.openedFiles.length,0,'a first or second generation failure cannot open a partial File');assert.equal(failed.downloads.length,0);assert.equal(failed.el.disabled,false);assert.equal(failed.el.textContent,'导出');
 });
});

test('recipient conflicts reject every file path before generation or popup creation',async t=>{
 const h=setup(t),value=entry('general');value.record.recipientConflict=true;
 await assert.rejects(h.api.exportRecord(value.record,h.el),/收货方资料不同/);await assert.rejects(h.api.exportRecords([value,entry('other')],h.el,{open:true}),/收货方资料不同/);await assert.rejects(h.api.printRecords([value],h.el),/收货方资料不同/);assert.equal(h.profiles(),0);assert.equal(h.w.pdfCalls.length,0);assert.equal(h.opened(),0);
});

test('long recipient names retain the delivery date without losing a split note in the ZIP',async t=>{
 const h=setup(t),entries=[entry('beverages'),entry('other')];for(const item of entries)item.record.store.name='合成门店'.repeat(100);
 await h.api.exportRecords(entries,h.el);const files=unzipSync(h.downloads[0][1]),names=Object.keys(files);assert.equal(names.length,2);
 assert.equal(names[0].split('/').at(-1),names[1].split('/').at(-1));for(const name of names){assert.ok(new TextEncoder().encode(name.split('/').at(-1)).length<=240);assert.match(name,/_2026-11-03\.pdf$/);assert.equal((await PDFDocument.load(files[name])).getPageCount(),1);}
});
