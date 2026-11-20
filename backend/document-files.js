import { PDFDocument, PDFArray, PDFDict, PDFName, PDFRawStream } from 'pdf-lib';

const MAX_BYTES=8*1024*1024, TTL=6*60*60, MAX_ACCOUNT_FILES=100, MAX_TENANT_BYTES=100*1024*1024;
const idPattern=/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/;
const pathPattern=/^\/api\/document-files\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})\/([^/]+\.pdf)$/;
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'SAMEORIGIN','Content-Security-Policy':"default-src 'none'; frame-ancestors 'self'; sandbox"};
const fail=(message,status=400,code='DOCUMENT_FILE_INVALID')=>{throw Object.assign(new Error(message),{status,code});};
const json=(value,status=200)=>Response.json(value,{status,headers});
function scope(principal){
  if(!principal)fail('请先登录。',401,'UNAUTHORIZED');
  if(!['admin','store'].includes(principal.role))fail('无权访问纳品书文件。',403,'FORBIDDEN');
  for(const key of ['tenantId','userId',...(principal.role==='store'?['storeId']:[])])if(typeof principal[key]!=='string'||!idPattern.test(principal[key]))fail('账号范围不正确。',403,'FORBIDDEN');
}
function origin(request,env){
  const url=new URL(request.url),local=env.LOCAL_TEST==='1'&&['localhost','127.0.0.1'].includes(url.hostname);
  if((!local&&(!env.PUBLIC_ORIGIN||url.origin!==env.PUBLIC_ORIGIN))||request.headers.get('Origin')!==url.origin||request.headers.get('Sec-Fetch-Site')==='cross-site')fail('请求来源不正确。',403,'FORBIDDEN');
}
function filename(value){
  let decoded;try{decoded=decodeURIComponent(value||'');}catch{fail('PDF 文件名不正确。');}
  if(!decoded||Array.from(decoded).length>200||!decoded.toLowerCase().endsWith('.pdf'))fail('PDF 文件名不正确。');
  const clean=decoded.normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,'_').replace(/\.pdf$/i,'').trim().replace(/[. ]+$/g,'');
  if(!clean)fail('PDF 文件名不正确。');
  return Array.from(clean).slice(0,170).join('')+'.pdf';
}
async function readPDF(request){
  if(request.headers.get('Content-Type')?.split(';')[0]!=='application/pdf')fail('请上传 PDF 文件。',415);
  if(Number(request.headers.get('Content-Length'))>MAX_BYTES)fail('PDF 文件过大，请分份导出。',413);
  const reader=request.body?.getReader();if(!reader)fail('PDF 文件不完整，请重新生成。');
  const parts=[];let size=0;
  while(true){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>MAX_BYTES){await reader.cancel();fail('PDF 文件过大，请分份导出。',413);}parts.push(value);}
  const bytes=new Uint8Array(size);let offset=0;for(const part of parts){bytes.set(part,offset);offset+=part.length;}
  const decoder=new TextDecoder();
  if(size<100||decoder.decode(bytes.subarray(0,5))!=='%PDF-'||!/(?:\r|\n)startxref\s+\d+\s+%%EOF\s*$/.test(decoder.decode(bytes.subarray(-2048))))fail('PDF 文件不完整，请重新生成。');
  try{
    const pdf=await PDFDocument.load(bytes,{ignoreEncryption:false,throwOnInvalidObject:true,updateMetadata:false});
    const pages=pdf.getPages();
    if(pages.length<1||pages.length>120||pages.some(page=>{const s=page.getSize();return !Number.isFinite(s.width)||!Number.isFinite(s.height)||s.width<=0||s.height<=0||s.width>14400||s.height>14400;}))throw new Error('page limit');
    // Our renderer emits passive PDF pages. Reject scripts, external resources,
    // interactive forms and embedded files even if uploaded by a logged-in user.
    const disallowed=new Set(['OpenAction','AA','JS','JavaScript','Launch','URI','GoToR','GoToE','SubmitForm','ImportData','EmbeddedFiles','EmbeddedFile','RichMedia','XFA','AcroForm']);
    const visited=new Set();let nodes=0;
    function inspect(object){
      if(!object||visited.has(object))return;visited.add(object);if(++nodes>50000)throw new Error('object limit');
      if(object instanceof PDFName&&disallowed.has(object.decodeText()))throw new Error('active content');
      if(object instanceof PDFRawStream)inspect(object.dict);
      else if(object instanceof PDFDict){for(const [key,value] of object.entries()){if(disallowed.has(key.decodeText()))throw new Error('active content');inspect(value);}}
      else if(object instanceof PDFArray)for(const value of object.asArray())inspect(value);
    }
    inspect(pdf.catalog);for(const [,object] of pdf.context.enumerateIndirectObjects())inspect(object);
  }catch{fail('PDF 文件无法读取或包含不支持的内容，请重新生成。');}
  return bytes;
}
async function checkStore(db,principal,storeId){
  if(typeof storeId!=='string'||!idPattern.test(storeId)||(principal.role==='store'&&principal.storeId!==storeId))fail('无法查看该门店的纳品书。',403,'FORBIDDEN');
  const row=await db.prepare('SELECT core_json FROM tenants WHERE id=?').bind(principal.tenantId).first();
  const store=row&&JSON.parse(row.core_json).stores?.find(value=>value.id===storeId);
  if(!store||(principal.role==='store'&&store.deletedAt))fail('无法查看该门店的纳品书。',403,'FORBIDDEN');
}

// The Worker authenticates every request, including native PDF viewer GET/HEAD
// requests. The random path is an identifier, never a bearer credential.
export async function handleDocumentFiles(request,env,principal,{writeGuard}={}){
  const url=new URL(request.url),match=url.pathname.match(pathPattern);
  if(url.pathname!=='/api/document-files'&&!match)return null;
  scope(principal);
  if(request.method==='POST'&&url.pathname==='/api/document-files'){
    origin(request,env);
    const name=filename(request.headers.get('X-Document-Filename')),storeId=request.headers.get('X-Document-Store');
    await checkStore(env.DB,principal,storeId);
    const bytes=await readPDF(request),id=crypto.randomUUID(),now=Math.floor(Date.now()/1000),expires=now+TTL;
    const key=`document-files/${principal.tenantId}/${principal.role}/${principal.userId}/${id}`;
    await env.DB.prepare('DELETE FROM document_files WHERE expires_at<=?').bind(now).run();
    try{
      await env.DB.batch([
        env.DB.prepare(`INSERT INTO document_files(id,tenant_id,user_id,role,store_id,object_key,filename,bytes,created_at,expires_at,ready)
          SELECT ?,?,?,?,?,?,?,?,?,?,0 WHERE
          (SELECT COUNT(*) FROM document_files WHERE tenant_id=? AND user_id=? AND role=? AND expires_at>?)<?
          AND (SELECT COALESCE(SUM(bytes),0) FROM document_files WHERE tenant_id=? AND expires_at>?)+?<=?`
          +(writeGuard?' AND ('+writeGuard.sql+')':''))
          .bind(id,principal.tenantId,principal.userId,principal.role,storeId,key,name,bytes.length,now,expires,
            principal.tenantId,principal.userId,principal.role,now,MAX_ACCOUNT_FILES,principal.tenantId,now,bytes.length,MAX_TENANT_BYTES,...(writeGuard?.params||[])),
        env.DB.prepare('INSERT INTO document_file_assertions(id,ok) VALUES (?,changes())').bind(id),
        env.DB.prepare('DELETE FROM document_file_assertions WHERE id=?').bind(id),
      ]);
    }catch(error){
      if(!/document_file_capacity|CHECK constraint/.test(String(error.message)))throw error;
      if(writeGuard){const current=await env.DB.prepare('SELECT ('+writeGuard.sql+') AS allowed').bind(...writeGuard.params).first();if(!current?.allowed)fail('登录状态已变更，请重新登录。',401,'ACCOUNT_CHANGED');}
      fail('临时 PDF 数量或容量已达上限，请稍后重试。',429,'DOCUMENT_FILE_CAPACITY');
    }
    try{
      await env.MEDIA.put(key,bytes,{expirationTtl:TTL,metadata:{mime:'application/pdf'}});
      await env.DB.prepare('UPDATE document_files SET ready=1 WHERE id=? AND tenant_id=?').bind(id,principal.tenantId).run();
    }catch(error){
      await env.DB.prepare('DELETE FROM document_files WHERE id=? AND tenant_id=?').bind(id,principal.tenantId).run();
      await env.MEDIA.delete(key).catch(()=>{});throw error;
    }
    return json({url:`/api/document-files/${id}/${encodeURIComponent(name)}`,filename:name,bytes:bytes.length,expiresAt:expires},201);
  }
  if(match&&['GET','HEAD'].includes(request.method)){
    if(request.headers.get('Sec-Fetch-Site')==='cross-site')fail('拒绝跨站请求。',403,'FORBIDDEN');
    const row=await env.DB.prepare('SELECT * FROM document_files WHERE id=? AND tenant_id=? AND user_id=? AND role=? AND expires_at>? AND ready=1')
      .bind(match[1],principal.tenantId,principal.userId,principal.role,Math.floor(Date.now()/1000)).first();
    if(!row||filename(match[2])!==row.filename)return json({error:'纳品书文件已过期或无权访问，请返回订单重新打开。'},404);
    await checkStore(env.DB,principal,row.store_id);
    const body=await env.MEDIA.get(row.object_key,'arrayBuffer');
    if(!body||body.byteLength!==row.bytes)return json({error:'PDF 文件暂未就绪，请返回订单重试。'},503);
    const encoded=encodeURIComponent(row.filename).replace(/['()*]/g,char=>'%'+char.charCodeAt(0).toString(16).toUpperCase());
    const ascii=row.filename.replace(/[^\x20-\x7e]/g,'_').replace(/_+/g,'_');
    return new Response(request.method==='HEAD'?null:body,{headers:{...headers,'Content-Type':'application/pdf','Content-Length':String(row.bytes),
      'Content-Disposition':`${url.searchParams.get('download')==='1'?'attachment':'inline'}; filename="${ascii==='_.pdf'?'delivery-note-'+row.id.slice(0,8)+'.pdf':ascii}"; filename*=UTF-8''${encoded}`}});
  }
  return json({error:'不支持的请求方式。'},405);
}
