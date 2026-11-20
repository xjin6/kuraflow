import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {PDFDocument} from 'pdf-lib';
import {handleDocumentFiles} from '../../backend/document-files.js';

const admin={role:'admin',accountRole:'owner',tenantId:'tenant-a',userId:'owner-a'};
const store={role:'store',accountRole:'owner',tenantId:'tenant-a',userId:'store-a-owner',storeId:'store-a'};
const origin='https://documents.example';
class D1 {
 constructor(){this.sqlite=new DatabaseSync(':memory:');const dir=new URL('../../backend/migrations/',import.meta.url);for(const file of readdirSync(dir).filter(v=>v.endsWith('.sql')).sort())this.sqlite.exec(readFileSync(new URL(file,dir),'utf8'));for(const id of ['a','b'])this.sqlite.prepare('INSERT INTO tenants(id,name,core_json) VALUES(?,?,?)').run('tenant-'+id,'Tenant '+id,JSON.stringify({stores:[{id:'store-'+id},{id:'other-'+id}],settings:{}}));}
 prepare(sql){const db=this.sqlite;const stmt=(args=[])=>({bind:(...next)=>stmt(next),first:async()=>db.prepare(sql).get(...args)||null,run:async()=>({meta:db.prepare(sql).run(...args)}),sync:()=>({meta:db.prepare(sql).run(...args)})});return stmt();}
 async batch(statements){this.beforeBatch?.();this.sqlite.exec('BEGIN');try{const result=statements.map(v=>v.sync());this.sqlite.exec('COMMIT');return result;}catch(e){this.sqlite.exec('ROLLBACK');throw e;}}
}
async function setup(){
 const DB=new D1(),objects=new Map(),puts=[];const MEDIA={put:async(key,bytes,options)=>{puts.push({key,options});objects.set(key,new Uint8Array(bytes).slice().buffer);},get:async key=>objects.get(key)||null,delete:async key=>objects.delete(key)};
 const env={DB,MEDIA,PUBLIC_ORIGIN:origin};const pdf=await PDFDocument.create();pdf.addPage();const bytes=await pdf.save();
 const request=(path,method='GET',body,headers={})=>new Request(origin+path,{method,headers:{Origin:origin,...headers},...(body?{body}:{})});
 const upload=(actor=admin,data=bytes,extra={})=>handleDocumentFiles(request('/api/document-files','POST',data,{'Content-Type':'application/pdf','X-Document-Filename':encodeURIComponent('合成門店_2026-11-20_納品書_001.pdf'),'X-Document-Store':'store-a',...extra}),env,actor,{writeGuard:{sql:'1',params:[]}});
 return {DB,MEDIA,env,bytes,objects,puts,request,upload};
}

test('temporary PDF has an authenticated UTF-8 filename and complete original bytes without business or image changes',async()=>{
 const h=await setup(),revision=h.DB.sqlite.prepare('SELECT revision FROM tenants WHERE id=?').get('tenant-a').revision;
 const saved=await h.upload();assert.equal(saved.status,201);const result=await saved.json();assert.match(result.url,/\.pdf$/);assert.match(h.puts[0].key,/^document-files\/tenant-a\/admin\/owner-a\//);assert.equal(h.puts[0].options.expirationTtl,21600);
 const response=await handleDocumentFiles(h.request(result.url),h.env,admin);assert.equal(response.status,200);assert.equal(response.headers.get('Content-Type'),'application/pdf');assert.match(response.headers.get('Content-Disposition'),/^inline;.*filename\*=UTF-8''/);assert.match(response.headers.get('Cache-Control'),/no-store/);assert.deepEqual(new Uint8Array(await response.arrayBuffer()),h.bytes);
 const head=await handleDocumentFiles(h.request(result.url,'HEAD'),h.env,admin);assert.equal(head.headers.get('Content-Length'),String(h.bytes.length));assert.equal((await head.arrayBuffer()).byteLength,0);
 const download=await handleDocumentFiles(h.request(result.url+'?download=1'),h.env,admin);assert.match(download.headers.get('Content-Disposition'),/^attachment;/);
 for(const table of ['orders','media_files','business_audit_log'])assert.equal(h.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM '+table).get().n,0);assert.equal(h.DB.sqlite.prepare('SELECT revision FROM tenants WHERE id=?').get('tenant-a').revision,revision);
});

test('tenant, individual, portal and store boundaries apply to every PDF request',async()=>{
 const h=await setup();await assert.rejects(h.upload(null),{status:401});await assert.rejects(h.upload({role:'platform'}),{status:403});await assert.rejects(h.upload(store,h.bytes,{'X-Document-Store':'other-a'}),{status:403});await assert.rejects(h.upload(admin,h.bytes,{'X-Document-Store':'store-b'}),{status:403});
 const result=await(await h.upload(store)).json();
 for(const actor of [admin,{...store,userId:'other-user'},{...store,tenantId:'tenant-b',storeId:'store-b'},{...store,storeId:'other-a'},{...store,role:'admin'}]){
  const response=await handleDocumentFiles(h.request(result.url),h.env,actor).catch(e=>({status:e.status}));assert.ok([403,404].includes(response.status));
 }
 await assert.rejects(handleDocumentFiles(h.request(result.url),h.env,null),{status:401});assert.equal((await handleDocumentFiles(h.request(result.url),h.env,store)).status,200);
 h.DB.sqlite.prepare('UPDATE document_files SET expires_at=1').run();assert.equal((await handleDocumentFiles(h.request(result.url),h.env,store)).status,404);
});

test('PDF structure, MIME, size and active content are validated before storage',async()=>{
 const h=await setup();
 for(const data of [new Uint8Array(),new TextEncoder().encode('<html>error</html>'),h.bytes.subarray(0,h.bytes.length-10),new TextEncoder().encode('%PDF-1.7\n'+'x'.repeat(200)+'\nstartxref\n0\n%%EOF')])await assert.rejects(h.upload(admin,data),{status:400});
 await assert.rejects(h.upload(admin,h.bytes,{'Content-Type':'text/html'}),{status:415});await assert.rejects(h.upload(admin,h.bytes,{'Content-Length':String(8388609)}),{status:413});
 const malicious=await PDFDocument.create();malicious.addPage();malicious.addJavaScript('script','app.alert("unsafe")');await assert.rejects(h.upload(admin,await malicious.save()),{status:400});
 assert.equal(h.objects.size,0);assert.equal(h.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM document_files').get().n,0);
});

test('origin validation, missing KV body, failed writes and revoked guards never produce a usable public URL',async()=>{
 const h=await setup();await assert.rejects(h.upload(admin,h.bytes,{Origin:'https://other.example'}),{status:403});await assert.rejects(h.upload(admin,h.bytes,{'Sec-Fetch-Site':'cross-site'}),{status:403});
 const result=await(await h.upload()).json();h.objects.clear();assert.equal((await handleDocumentFiles(h.request(result.url),h.env,admin)).status,503);
 h.MEDIA.put=async()=>{throw new Error('KV failed');};await assert.rejects(h.upload(),/KV failed/);assert.equal(h.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM document_files').get().n,1);
 await assert.rejects(handleDocumentFiles(h.request('/api/document-files','POST',h.bytes,{'Content-Type':'application/pdf','X-Document-Filename':'test.pdf','X-Document-Store':'store-a'}),h.env,admin,{writeGuard:{sql:'0',params:[]}}),{status:401,code:'ACCOUNT_CHANGED'});
 assert.equal(h.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM document_file_assertions').get().n,0);
});

test('concurrent uploads reserve the last account slot atomically',async()=>{
 const h=await setup(),now=Math.floor(Date.now()/1000),insert=h.DB.sqlite.prepare('INSERT INTO document_files VALUES (?,?,?,?,?,?,?,?,?,?,?)');
 for(let i=0;i<99;i++)insert.run('file-'+i,'tenant-a','owner-a','admin','store-a','key-'+i,'file.pdf',100,now,now+3600,1);
 const results=await Promise.allSettled([h.upload(),h.upload()]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(results.find(r=>r.status==='rejected').reason.status,429);assert.equal(h.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM document_files').get().n,100);
});

test('Workers runtime reads the original PDF from KV with D1 scope and disposition intact',async()=>{
 const {build}=await import('esbuild'),{Miniflare,convertV4MiniflareOptions}=await import('miniflare');
 const script=(await build({stdin:{contents:`import {handleDocumentFiles} from './backend/document-files.js';export default {async fetch(request,env){try{return await handleDocumentFiles(request,env,{role:'admin',accountRole:'owner',tenantId:'tenant-a',userId:'owner-a'},{writeGuard:{sql:'1',params:[]}});}catch(e){return Response.json({error:e.message},{status:e.status||500});}}};`,resolveDir:process.cwd()},bundle:true,format:'esm',write:false,platform:'browser',logLevel:'silent'})).outputFiles[0].text;
 const runtime=new Miniflare(convertV4MiniflareOptions({workers:[{name:'document-files-runtime',modules:true,script,compatibilityDate:'2026-10-08',bindings:{LOCAL_TEST:'1'},d1Databases:{DB:'document-files'},kvNamespaces:{MEDIA:'document-files-media'}}]}));
 try{
  const db=await runtime.getD1Database('DB');for(const file of ['0001_business.sql','0019_document_files.sql'])await db.exec(readFileSync(new URL('../../backend/migrations/'+file,import.meta.url),'utf8').replace(/--[^\n]*/g,'').replace(/\s+/g,' '));
  await db.prepare('INSERT INTO tenants(id,name,core_json) VALUES(?,?,?)').bind('tenant-a','Synthetic',JSON.stringify({stores:[{id:'store-a'}]})).run();
  const fixture=await PDFDocument.create();fixture.addPage();const bytes=await fixture.save();
  const response=await runtime.dispatchFetch('http://localhost/api/document-files',{method:'POST',headers:{Origin:'http://localhost','Content-Type':'application/pdf','X-Document-Filename':encodeURIComponent('合成納品書.pdf'),'X-Document-Store':'store-a'},body:bytes});assert.equal(response.status,201,await response.clone().text());
  const result=await response.json(),download=await runtime.dispatchFetch('http://localhost'+result.url);assert.equal(download.status,200);assert.deepEqual(new Uint8Array(await download.arrayBuffer()),bytes);assert.match(download.headers.get('Content-Disposition'),/filename\*=UTF-8''/);
 }finally{await runtime.dispose();}
});
