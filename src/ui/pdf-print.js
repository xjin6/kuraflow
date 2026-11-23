import {t, translatedError} from '../i18n/index.js';
import {safePDFFilename} from './pdf-file.js';
const loadPDFRenderer=()=>{const url='/public/vendor/pdfjs/pdf.mjs';return import(url);};

// The click opens a window before asynchronous preparation consumes activation.
// This view renders the very same completed PDFs used for viewing and sharing.
export function openPDFPrintWindow({loadRenderer=loadPDFRenderer,timeoutMs=45000,filename}={}) {
  const popup=window.open('about:blank','_blank');
  if(!popup)throw new Error(t('打印窗口被拦截，请允许本站弹出窗口后重试。'));
  popup.opener=null;
  const doc=popup.document;
  doc.title=filename?safePDFFilename(filename).replace(/\.pdf$/i,''):t('打印纳品书');doc.documentElement.lang=document.documentElement.lang||'zh-CN';
  const style=doc.createElement('style');
  style.textContent=`*{box-sizing:border-box}body{margin:0;background:#f4f5f6;color:#25313a;font:14px/1.5 system-ui,sans-serif}header{position:sticky;top:0;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 16px;background:white;border-bottom:1px solid #e1e5e9}header span{flex:1;min-width:0}header div{display:flex;gap:8px;flex-shrink:0}button{font:inherit;min-height:40px;padding:8px 14px;border:1px solid #ced5dc;border-radius:6px;background:white;color:inherit;cursor:pointer}button:disabled{opacity:.5;cursor:default}main{padding:16px}.page{width:297mm;height:210mm;max-width:100%;margin:0 auto 16px;background:white}.page img{display:block;width:100%;height:100%;object-fit:contain}@media screen and (max-width:1123px){.page{height:auto;aspect-ratio:297/210}}@page{size:A4 landscape;margin:0}@media print{body{background:white}header{display:none}main{padding:0}.page{width:297mm;height:210mm;max-width:none;margin:0;break-after:page;page-break-after:always}.page:last-child{break-after:auto;page-break-after:auto}}`;
  doc.head.append(style);
  const header=doc.createElement('header'),status=doc.createElement('span'),controls=doc.createElement('div'),button=doc.createElement('button'),close=doc.createElement('button'),retry=doc.createElement('button'),pages=doc.createElement('main');
  status.setAttribute('role','status');status.textContent=t('正在准备打印…');
  button.type=close.type=retry.type='button';button.textContent=t('打印');button.disabled=true;
  close.textContent=t('关闭');retry.textContent=t('重试');retry.hidden=true;
  controls.append(retry,button,close);header.append(status,controls);doc.body.replaceChildren(header,pages);
  let generation=0,prepared=null,activeTask=null,activeRender=null,timer=null,closedPoll=null,abortPreparation=null,initialExpired=false;
  const objectURLs=new Set();
  const stop=()=>{generation++;abortPreparation?.(new DOMException('Print preparation stopped','AbortError'));abortPreparation=null;clearTimeout(timer);clearInterval(closedPoll);activeRender?.cancel();if(activeTask)void activeTask.destroy().catch(()=>{});activeTask=null;activeRender=null;};
  const release=()=>{for(const url of objectURLs)URL.revokeObjectURL(url);objectURLs.clear();};
  const dispose=()=>{stop();release();};
  const alive=run=>{if(popup.closed||run!==generation)throw new DOMException('Print window closed or preparation stopped','AbortError');};
  function fail(error){stop();if(!popup.closed){pages.replaceChildren();release();button.disabled=true;retry.hidden=!prepared;status.textContent=translatedError(error.message);status.setAttribute('role','alert');}}
  function print(){
    if(popup.closed)return;
    try{if(typeof popup.print!=='function')throw new Error();popup.focus();popup.print();}
    catch{status.textContent=t('此浏览器未能打开系统打印，请保存 PDF 后重试。');status.setAttribute('role','alert');}
  }
  button.addEventListener('click',print);
  close.addEventListener('click',()=>{dispose();popup.close();});
  popup.addEventListener('pagehide',dispose);
  popup.addEventListener('afterprint',()=>{if(!popup.closed){status.textContent=t('打印窗口已关闭，可再次打印或关闭此页。');status.setAttribute('role','status');button.disabled=false;}});
  async function show(documents){
    if(initialExpired||popup.closed)throw new DOMException('Print preparation stopped','AbortError');
    stop();release();prepared=documents;pages.replaceChildren();button.disabled=true;retry.hidden=true;status.setAttribute('role','status');status.textContent=t('正在准备打印…');
    const run=generation;
    const interrupted=new Promise((_,reject)=>{abortPreparation=reject;});interrupted.catch(()=>{});
    const wait=promise=>Promise.race([promise,interrupted]);
    timer=setTimeout(()=>fail(new Error(t('打印准备超时，请重试。'))),timeoutMs);
    closedPoll=setInterval(()=>{if(popup.closed)dispose();},500);
    try{
      alive(run);
      let pdfjs;try{pdfjs=await wait(loadRenderer());}catch(error){if(error.name==='AbortError')throw error;throw new Error(t('打印组件加载失败，请检查网络后重试。'));}
      alive(run);pdfjs.GlobalWorkerOptions.workerSrc='/public/vendor/pdfjs/pdf.worker.min.mjs';
      const staged=doc.createDocumentFragment();let count=0;
      for(const bytes of documents){
        alive(run);const task=pdfjs.getDocument({data:new Uint8Array(bytes),isEvalSupported:false,useWasm:false,
          cMapUrl:'/public/vendor/pdfjs/cmaps/',cMapPacked:true,standardFontDataUrl:'/public/vendor/pdfjs/standard_fonts/'});activeTask=task;
        try{
          const pdf=await wait(task.promise);alive(run);
          if(!pdf.numPages||count+pdf.numPages>120)throw new Error(t('打印页数超出限制，请分份打印。'));
          for(let index=1;index<=pdf.numPages;index++){
            alive(run);status.textContent=t('正在准备第 {0} 页…',[count+1]);
            const page=await wait(pdf.getPage(index)),viewport=page.getViewport({scale:2}),canvas=document.createElement('canvas');
            canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
            try{
              activeRender=page.render({canvasContext:canvas.getContext('2d'),viewport,background:'rgb(255,255,255)'});await wait(activeRender.promise);activeRender=null;
              alive(run);const image=doc.createElement('img'),sheet=doc.createElement('section');
              image.alt=t('纳品书第 {0} 页',[++count]);sheet.className='page';
              const blob=await wait(new Promise(resolve=>canvas.toBlob(resolve,'image/png')));alive(run);
              if(!blob)throw new Error(t('打印页面生成失败，请重试。'));
              const url=URL.createObjectURL(blob);objectURLs.add(url);
              await wait(new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=()=>reject(new Error(t('打印页面生成失败，请重试。')));image.src=url;}));
              alive(run);sheet.append(image);staged.append(sheet);
            }finally{canvas.width=0;canvas.height=0;page.cleanup();}
          }
        }finally{if(activeTask===task)activeTask=null;await task.destroy();}
      }
      alive(run);abortPreparation=null;clearTimeout(timer);clearInterval(closedPoll);pages.replaceChildren(staged);button.disabled=false;status.textContent=t('共 {0} 页，可再次点击打印。',[count]);
      print();
    }catch(error){if(run===generation)fail(error);if(error.name!=='AbortError')throw error;}
  }
  retry.addEventListener('click',()=>{if(prepared)void show(prepared).catch(()=>{});});
  // Font/profile preparation happens before show(); it also needs an exit from
  // a permanently pending request. A later result cannot resurrect a closed page.
  timer=setTimeout(()=>{initialExpired=true;fail(new Error(t('打印准备超时，请关闭后重试。')));},timeoutMs);
  return {fail,show};
}
