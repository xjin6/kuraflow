import {PDFDocument} from 'pdf-lib';
const fixtureDoc=await PDFDocument.create();fixtureDoc.addPage();const fixturePDF=await fixtureDoc.save();
import test from 'node:test';import assert from 'node:assert/strict';import {build} from 'esbuild';import {JSDOM} from 'jsdom';import {unzipSync} from 'fflate';
const bundle=(await build({entryPoints:['src/features/settlement/settlement-ui.js'],bundle:true,write:false,format:'iife',globalName:'Settlement',logLevel:'silent',plugins:[{name:'pdf-probe',setup(b){b.onResolve({filter:/\/order-pdf\.js$/},()=>({path:'pdf-probe',namespace:'probe'}));b.onLoad({filter:/.*/,namespace:'probe'},()=>({contents:"export async function createOrderPDF(record){globalThis.pdfCalls.push(record);if(globalThis.failAt===globalThis.pdfCalls.length)throw Error('render failed');return new Uint8Array(globalThis.pdfFixture);}",loader:'js'}));}}]})).outputFiles[0].text;
function setup(t,{role='admin',failAt=0,blocked=false}={}){const dom=new JSDOM('<button id="download">导出</button>',{url:'https://download.test',runScripts:'outside-only'});t.after(()=>dom.window.close());const w=dom.window;w.TextDecoder=TextDecoder;w.File=File;w.Blob=Blob;w.pdfFixture=Array.from(fixturePDF);w.pdfCalls=[];w.failAt=failAt;w.eval(bundle);const downloads=[],prints=[],failures=[],openedFiles=[];let profiles=0,opened=0;
 const api=w.Settlement.createSettlementUI({model:{state:{}},ui:{role},company:{name:'备用'},activeStore:()=>({id:'s1'}),getDocumentProfile:async()=>{profiles++;return {issuer:{name:'授权开票方'}};},openPrintWindow:()=>{opened++;if(blocked)throw Error('popup blocked');return {show:async bytes=>prints.push(bytes),fail:error=>failures.push(error.message)};},openPDFFile:file=>openedFiles.push(file),download:(...args)=>downloads.push(args),toast:()=>{}});
 return {api,w,el:w.document.querySelector('button'),downloads,prints,failures,openedFiles,opened:()=>opened,profiles:()=>profiles};}
const entry=(kind,storeId='s1')=>({kind,label:kind==='beverages'?'饮品':'其他商品',record:{store:{id:storeId,name:'测试/门店'},order:{deliveryDate:'2026-11-03'},id:'o1',issuer:{},lines:[]}});
test('two notes use one archive with distinct safe PDF filenames and one issuer fetch',async t=>{const h=setup(t);await h.api.exportRecords([entry('beverages'),entry('other')],h.el);assert.equal(h.downloads.length,1);assert.equal(h.downloads[0][2],'application/zip');const files=unzipSync(h.downloads[0][1]);assert.equal(Object.keys(files).length,2);assert.ok(Object.keys(files).every(name=>!name.includes('/')&&name.endsWith('.pdf')));assert.ok(Object.keys(files).some(name=>name.includes('饮品')));assert.ok(Object.keys(files).some(name=>name.includes('其他商品')));assert.equal(h.profiles(),1);assert.equal(h.w.pdfCalls[1].issuer.name,'授权开票方');assert.equal(h.el.disabled,false);});
test('failure in the second PDF downloads no partial archive and restores the action',async t=>{const h=setup(t,{failAt:2});await assert.rejects(h.api.exportRecords([entry('beverages'),entry('other')],h.el),/render failed/);assert.equal(h.downloads.length,0);assert.equal(h.el.disabled,false);assert.equal(h.el.textContent,'导出');});
test('one populated group downloads a PDF directly; store access is checked before generation',async t=>{const h=setup(t,{role:'client'});await assert.rejects(h.api.exportRecords([entry('beverages'),entry('other','s2')],h.el),/无法查看/);assert.equal(h.profiles(),0);await h.api.exportRecords([entry('beverages')],h.el);assert.equal(h.downloads.length,1);assert.equal(h.downloads[0][2],'application/pdf');});
test('print opens synchronously and prepares both original PDF records with the authorized issuer',async t=>{
 const h=setup(t),promise=h.api.printRecords([entry('beverages'),entry('other')],h.el);
 assert.equal(h.opened(),1);await promise;assert.equal(h.profiles(),1);assert.equal(h.prints[0].length,2);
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
 const h=setup(t,{role});await h.api.exportRecord(entry('general').record,h.el,'合并纳品书.pdf');assert.equal(h.openedFiles.length,1);assert.equal(h.openedFiles[0].name,'合并纳品书.pdf');assert.equal(h.openedFiles[0].type,'application/pdf');assert.equal((await PDFDocument.load(await h.openedFiles[0].arrayBuffer())).getPageCount(),1);assert.equal(h.downloads.length,0);assert.equal(h.el.disabled,false);
});
test('direct preview combines both split notes only after all PDF generation succeeds',async t=>{
 const h=setup(t);await h.api.exportRecords([entry('beverages'),entry('other')],h.el,{open:true});assert.equal(h.openedFiles.length,1);assert.equal((await PDFDocument.load(await h.openedFiles[0].arrayBuffer())).getPageCount(),2);assert.equal(h.downloads.length,0);
 const failed=setup(t,{failAt:2});await assert.rejects(failed.api.exportRecords([entry('beverages'),entry('other')],failed.el,{open:true}),/render failed/);assert.equal(failed.openedFiles.length,0);assert.equal(failed.el.disabled,false);
});
test('direct order preview enforces store scope and restores action after generation errors',async t=>{
 const h=setup(t,{role:'client'});await assert.rejects(h.api.exportRecord(entry('general','s2').record,h.el),/无法查看/);assert.equal(h.openedFiles.length,0);assert.equal(h.profiles(),0);
 const failed=setup(t,{failAt:1});await assert.rejects(failed.api.exportRecord(entry('general').record,failed.el),/render failed/);assert.equal(failed.openedFiles.length,0);assert.equal(failed.el.disabled,false);assert.equal(failed.el.textContent,'导出');
});
