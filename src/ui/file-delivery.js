import {t,tx} from '../i18n/index.js';

export function downloadFile(name,contents,type='text/csv;charset=utf-8') {
  const blob=contents instanceof Blob?contents:new Blob([contents],{type});
  if(!blob.size)throw new Error('文件为空，请重新生成。');
  const url=URL.createObjectURL(blob),link=document.createElement('a');
  link.href=url;link.download=name;document.body.append(link);link.click();link.remove();
  // iOS may keep reading the Blob while its preview/share sheet is open.
  // Do not revoke after one second; the browser also frees it on document exit.
  setTimeout(()=>URL.revokeObjectURL(url),15*60*1000);
}

// Navigate this tab to the completed PDF. Unlike a new popup, this remains
// reliable after asynchronous font/profile loading on iOS; Back returns to orders.
export function openPDFFile(file) {
  if(file?.type!=='application/pdf'||!file.size)throw new Error('PDF 文件不完整，请重新生成。');
  const url=URL.createObjectURL(file),link=document.createElement('a');
  link.href=url;link.target='_self';
  document.body.append(link);link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),15*60*1000);
}

export function pdfFile(name,bytes) {
  const data=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes);
  if(data.length<100||new TextDecoder().decode(data.subarray(0,5))!=='%PDF-'||!new TextDecoder().decode(data.subarray(-1024)).includes('%%EOF'))throw new Error('PDF 文件不完整，请重新生成。');
  return new File([data],name.replace(/[\\/:*?"<>|]/g,'_'),{type:'application/pdf'});
}

export function createFileDelivery({modal,button,escape:esc,download=downloadFile}) {
  let pending=null;
  const shareable=files=>{try{return typeof navigator.share==='function'&&typeof navigator.canShare==='function'&&navigator.canShare({files});}catch{return false;}};
  function show(current){
    const {files}=current;
    modal(tx('纳品书已生成'),`<p>${tx('文件已准备好，可分享或下载。')}</p><div class="file-delivery-files">${files.map((file,index)=>`<div class="file-delivery-row"><p>${esc(file.name)} · ${Math.ceil(file.size/1024)} KB</p>${files.length>1?`<div>${button(tx('下载'),'file-delivery-download-one','ghost',`data-file-index="${index}"`)}${shareable([file])?button(tx('分享'),'file-delivery-share-one','ghost',`data-file-index="${index}"`):''}</div>`:''}</div>`).join('')}</div><p id="file-delivery-error" role="alert"></p>`,button(tx('关闭'),'close','secondary')+button(tx('下载'),'file-delivery-download','secondary')+(shareable(files)?button(tx('分享文件'),'file-delivery-share','primary'):''));
  }
  function present(files,archive=null) {
    const mobile=globalThis.matchMedia?.('(pointer: coarse), (max-width: 760px)').matches||shareable(files);
    if(!mobile)return false;
    pending={files,archive};show(pending);return true;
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
      if(files.length)await navigator.share({files});
    } catch(failure) {
      if(failure.name!=='AbortError'&&error.isConnected)error.textContent=t('分享未完成，请重试或下载文件后发送。');
    } finally {current.busy=false;if(el.isConnected)el.disabled=false;}
    return true;
  }
  return {present,handleAction};
}
