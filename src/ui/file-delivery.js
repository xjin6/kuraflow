import {t,tx} from '../i18n/index.js';
import {pdfFile,safePDFFilename} from './pdf-file.js';
export {pdfFile,safePDFFilename} from './pdf-file.js';
let previewRequest=0;

export function downloadFile(name,contents,type='text/csv;charset=utf-8') {
  const blob=contents instanceof Blob?contents:new Blob([contents],{type});
  if(!blob.size)throw new Error('文件为空，请重新生成。');
  const url=URL.createObjectURL(blob),link=document.createElement('a');
  link.href=url;link.download=name;document.body.append(link);link.click();link.remove();
  // iOS may keep reading the Blob while its preview/share sheet is open.
  // Do not revoke after one second; the browser also frees it on document exit.
  setTimeout(()=>URL.revokeObjectURL(url),15*60*1000);
}

// Keep the completed File in our own PDF preview. Browser-native PDF viewers
// choose their own share payload (often a URL as well as a file); they cannot
// be controlled by our files-only Web Share handler.
export function openPDFFile(file,{url:preparedURL}={}) {
  if(file?.type!=='application/pdf'||!file.size)throw new Error('PDF 文件不完整，请重新生成。');
  if(preparedURL&&!/^\/api\/document-files\/[a-f0-9-]{36}\/[^/?#]+\.pdf$/.test(preparedURL))throw new Error('PDF 文件地址无效，请重试。');
  const request=++previewRequest;
  return file.arrayBuffer().then(async bytes=>{
    if(request!==previewRequest)return;
    const namedFile=pdfFile(file.name,new Uint8Array(bytes));
    const {showPDFPreview}=await import('./pdf-preview.js');
    if(request!==previewRequest)return;
    return showPDFPreview(namedFile,{download:downloadFile});
  });
}

// Kept for authenticated named-download compatibility. PDF preview and sharing
// use the in-memory File directly and do not require uploading it to this URL.
export async function prepareAuthenticatedPDFFile(file,{storeId}={}) {
  if(file?.type!=='application/pdf'||!file.size||!storeId)throw new Error('PDF 文件不完整，请重新生成。');
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),30000);
  try{
    const response=await fetch('/api/document-files',{method:'POST',credentials:'same-origin',cache:'no-store',signal:controller.signal,
      headers:{'Content-Type':'application/pdf','X-Document-Filename':encodeURIComponent(safePDFFilename(file.name)),'X-Document-Store':storeId},body:file});
    const result=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(result.error||t('PDF 文件准备失败，请重试。'));
    if(!/^\/api\/document-files\/[a-f0-9-]{36}\/[^/?#]+\.pdf$/.test(result.url||''))throw new Error(t('PDF 文件地址无效，请重试。'));
    // Verify storage visibility before leaving the saved order/receipt page.
    const check=await fetch(result.url,{method:'HEAD',credentials:'same-origin',cache:'no-store',signal:controller.signal});
    if(!check.ok||check.headers.get('Content-Type')?.split(';')[0]!=='application/pdf'||Number(check.headers.get('Content-Length'))!==file.size)
      throw new Error(t('PDF 文件暂未就绪，请重试。'));
    return {url:result.url};
  }catch(error){if(error.name==='AbortError')throw new Error(t('PDF 文件准备超时，请重试。'));throw error;}
  finally{clearTimeout(timer);}
}

export function createFileDelivery({modal,button,escape:esc,download=downloadFile}) {
  let pending=null;
  const shareable=files=>{try{return typeof navigator.share==='function'&&typeof navigator.canShare==='function'&&navigator.canShare({files});}catch{return false;}};
  function show(current){
    const {files,archive,labels=[]}=current;
    modal(tx('纳品书已生成'),`<p>${tx('文件已准备好，可分享或下载。')}</p><div class="file-delivery-files">${files.map((file,index)=>`<div class="file-delivery-row"><p>${labels[index]?`<strong>${tx(labels[index])}</strong><br>`:''}${esc(file.name)} · ${Math.ceil(file.size/1024)} KB</p>${files.length>1?`<div>${button(tx('保存 PDF'),'file-delivery-download-one','ghost',`data-file-index="${index}"`)}${shareable([file])?button(tx('分享'),'file-delivery-share-one','ghost',`data-file-index="${index}"`):''}</div>`:''}</div>`).join('')}</div><p id="file-delivery-error" role="alert"></p>`,button(tx('关闭'),'close','secondary')+button(tx(archive?'下载全部（ZIP）':'保存 PDF'),'file-delivery-download','secondary')+(files.length===1&&shareable(files)?button(tx('分享文件'),'file-delivery-share','primary'):''));
  }
  function present(files,archive=null,labels=[]) {
    const mobile=globalThis.matchMedia?.('(pointer: coarse), (max-width: 760px)').matches||shareable(files);
    if(!mobile)return false;
    pending={files,archive,labels};show(pending);return true;
  }
  async function handleAction(action,el) {
    if(!['file-delivery-share','file-delivery-download','file-delivery-share-one','file-delivery-download-one'].includes(action))return false;
    if(!pending||!document.getElementById('file-delivery-error'))return true;
    const current=pending,error=document.getElementById('file-delivery-error');error.textContent='';
    const index=Number(el.dataset?.fileIndex),one=Number.isInteger(index)?current.files[index]:null;
    if(action==='file-delivery-download'||action==='file-delivery-download-one'){
      const file=action.endsWith('-one')?one:current.archive||current.files[0];if(file)download(file.name,file,file.type);return true;
    }
    if(current.busy)return true;
    current.busy=true;el.disabled=true;
    try {
      // No async preparation before this call: preserve this tap's activation.
      const files=action.endsWith('-one')?(one?[one]:[]):current.files;
      if(files.length===1&&files[0].type==='application/pdf'&&files[0].size>0&&shareable(files))await navigator.share({files});
    } catch(failure) {
      if(failure.name!=='AbortError'&&error.isConnected)error.textContent=t('分享未完成，请重试或下载文件后发送。');
    } finally {current.busy=false;if(el.isConnected)el.disabled=false;}
    return true;
  }
  return {present,handleAction};
}
