import {t, translatedError} from '../i18n/index.js';

// Open synchronously from the click, before fonts/PDF generation can consume
// browser user activation. Render the existing PDF rather than a second layout.
export function openPDFPrintWindow() {
  const popup=window.open('about:blank','_blank');
  if(!popup)throw new Error(t('打印窗口被拦截，请允许本站弹出窗口后重试。'));
  popup.opener=null;
  const doc=popup.document;
  doc.title=t('打印纳品书');doc.documentElement.lang=document.documentElement.lang||'zh-CN';
  const style=doc.createElement('style');
  style.textContent=`*{box-sizing:border-box}body{margin:0;background:#f4f5f6;color:#25313a;font:14px/1.5 system-ui,sans-serif}header{position:sticky;top:0;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 20px;background:white;border-bottom:1px solid #e1e5e9}button{font:inherit;padding:8px 18px;border:1px solid #ced5dc;border-radius:6px;background:white;color:inherit;cursor:pointer}button:disabled{opacity:.5;cursor:default}main{padding:20px}.page{width:297mm;height:210mm;max-width:100%;margin:0 auto 20px;background:white}.page img{display:block;width:100%;height:100%;object-fit:contain}@media screen and (max-width:1123px){.page{height:auto;aspect-ratio:297/210}}@page{size:A4 landscape;margin:0}@media print{body{background:white}header{display:none}main{padding:0}.page{width:297mm;height:210mm;max-width:none;margin:0;break-after:page;page-break-after:always}.page:last-child{break-after:auto;page-break-after:auto}}`;
  doc.head.append(style);
  const header=doc.createElement('header'),status=doc.createElement('span'),button=doc.createElement('button'),pages=doc.createElement('main');
  status.setAttribute('role','status');status.textContent=t('正在准备打印…');
  button.type='button';button.textContent=t('打印');button.disabled=true;
  header.append(status,button);doc.body.replaceChildren(header,pages);
  const alive=()=>{if(popup.closed)throw new DOMException('Print window closed','AbortError');};
  const print=()=>{alive();popup.focus();popup.print();};
  button.addEventListener('click',print);
  return {
    fail(error){if(!popup.closed){pages.replaceChildren();button.disabled=true;status.textContent=translatedError(error.message);}},
    async show(documents) {
      alive();
      const url='/public/vendor/pdfjs/pdf.mjs',pdfjs=await import(url);
      pdfjs.GlobalWorkerOptions.workerSrc='/public/vendor/pdfjs/pdf.worker.min.mjs';
      // Prepare every page before enabling printing: a failed second document
      // must not produce an apparently complete, partial delivery note.
      const staged=doc.createDocumentFragment();let count=0;
      for(const bytes of documents){
        alive();const task=pdfjs.getDocument({data:new Uint8Array(bytes),isEvalSupported:false,useWasm:false,
          cMapUrl:'/public/vendor/pdfjs/cmaps/',cMapPacked:true,standardFontDataUrl:'/public/vendor/pdfjs/standard_fonts/'});
        try{
          const pdf=await task.promise;
          for(let index=1;index<=pdf.numPages;index++){
            alive();const page=await pdf.getPage(index),viewport=page.getViewport({scale:3}),canvas=document.createElement('canvas');
            canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
            try{
              await page.render({canvasContext:canvas.getContext('2d'),viewport,background:'rgb(255,255,255)'}).promise;
              alive();const image=doc.createElement('img'),sheet=doc.createElement('section');
              image.alt=t('纳品书第 {0} 页',[++count]);sheet.className='page';
              await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=()=>reject(new Error(t('打印页面生成失败，请重试。')));image.src=canvas.toDataURL('image/png');});
              sheet.append(image);staged.append(sheet);
            }finally{canvas.width=0;canvas.height=0;page.cleanup();}
          }
        }finally{await task.destroy();}
      }
      alive();pages.replaceChildren(staged);button.disabled=false;status.textContent=t('共 {0} 页，可再次点击打印。',[count]);
      // Some mobile browsers require another explicit tap; keep the visible
      // print action available even when automatic print is not supported.
      try{print();}catch{status.textContent=t('打印已准备好，请点击打印。');}
    },
  };
}
