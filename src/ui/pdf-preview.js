import {t,setI18nText} from '../i18n/index.js';
import {safePDFFilename} from './pdf-file.js';

const HISTORY_KEY='__kuraflowPDFPreview';
const loadRenderer=()=>{const url='/public/vendor/pdfjs/pdf.mjs';return import(url);};
let activeViewer=null,historyExit=null,openGeneration=0;
const abort=()=>new DOMException('PDF preview closed','AbortError');
const safely=fn=>{try{const result=fn();result?.catch?.(()=>{});}catch{}};
const marker=state=>state&&typeof state==='object'?state[HISTORY_KEY]:null;
const sameHistoryState=(left,right)=>{try{return JSON.stringify(left)===JSON.stringify(right);}catch{return false;}};
function defaultDownload(name,file){
  const url=URL.createObjectURL(file),link=document.createElement('a');link.href=url;link.download=name;document.body.append(link);link.click();link.remove();
  // The receiving browser may still be reading the download after preview closes.
  setTimeout(()=>URL.revokeObjectURL(url),15*60*1000);
}
function leaveHistory(id,previousState,url){
  if(marker(history.state)!==id)return;
  let done;const promise=new Promise(resolve=>{done=resolve;});historyExit=promise;
  const finish=event=>{if(event&&location.href===url&&sameHistoryState(event.state,previousState))event.stopImmediatePropagation();window.removeEventListener('popstate',finish,true);if(historyExit===promise)historyExit=null;done();};
  window.addEventListener('popstate',finish,{once:true,capture:true});
  try{history.back();}catch{safely(()=>history.replaceState(previousState,'',url));finish();}
}

// The File is complete before this function runs. PDF.js receives a separate
// byte buffer; its worker can transfer that buffer without changing share bytes.
export async function showPDFPreview(file,{download=defaultDownload,loadPDFJS=loadRenderer}={}){
  if(file?.type!=='application/pdf'||!Number.isSafeInteger(file.size)||file.size<1||typeof file.arrayBuffer!=='function')throw new Error(t('PDF 文件不完整，请重新生成。'));
  const opening=++openGeneration,requestedURL=location.href;
  if(historyExit)await historyExit;
  if(opening!==openGeneration||location.href!==requestedURL)return {closed:true,close(){},ready:Promise.resolve(false)};
  const name=safePDFFilename(file.name),shareFile=file.name===name?file:new File([file],name,{type:'application/pdf',lastModified:file.lastModified});
  const replaced=activeViewer?.replace();
  const previousFocus=replaced?.focus||document.activeElement,focusId=previousFocus?.id;
  const scrollX=window.scrollX||0,scrollY=window.scrollY||0;
  const id='pdf-'+crypto.randomUUID(),baseState=replaced?replaced.state:history.state,url=location.href;
  let historyOwned=false;
  try{const state={...(baseState&&typeof baseState==='object'?baseState:{}),[HISTORY_KEY]:id};if(replaced?.historyOwned)history.replaceState(state,'',url);else history.pushState(state,'',url);historyOwned=true;}catch{}
  const root=document.createElement('section');root.className='pdf-preview';root.dataset.pdfPreview=id;root.setAttribute('role','dialog');root.setAttribute('aria-modal','true');root.setAttribute('aria-label',t('PDF 预览'));root.tabIndex=-1;
  const header=document.createElement('header'),title=document.createElement('h2'),actions=document.createElement('div'),tools=document.createElement('div');header.className='pdf-preview-header';actions.className='pdf-preview-actions';tools.className='pdf-preview-zoom';tools.setAttribute('role','group');tools.setAttribute('aria-label',t('页面缩放'));
  title.id=id+'-title';title.className='pdf-preview-title';title.textContent=name;root.setAttribute('aria-labelledby',title.id);
  function button(action,read,primary=false){const node=document.createElement('button');node.type='button';node.className='btn '+(primary?'btn-primary':'btn-secondary');node.dataset.pdfAction=action;setI18nText(node,read);return node;}
  const back=button('close',()=>t('返回')),save=button('save',()=>t('保存 PDF')),share=button('share',()=>t('分享 PDF'),true);
  const smaller=button('zoom-out',()=>t('缩小')),larger=button('zoom-in',()=>t('放大')),fit=button('fit',()=>t('适合宽度')),zoomLabel=document.createElement('output');zoomLabel.className='pdf-preview-scale';zoomLabel.textContent='100%';
  const status=document.createElement('p'),shareHint=document.createElement('p'),error=document.createElement('p'),retry=button('retry',()=>t('重试预览'));
  status.className='pdf-preview-status';status.setAttribute('role','status');setI18nText(status,()=>t('正在载入 PDF…'));
  shareHint.className='pdf-preview-share-hint';shareHint.id=id+'-share-hint';error.className='pdf-preview-error';error.setAttribute('role','alert');retry.hidden=true;
  let canShare=false;try{canShare=typeof navigator.share==='function'&&typeof navigator.canShare==='function'&&navigator.canShare({files:[shareFile]})===true;}catch{}
  share.disabled=!canShare;share.setAttribute('aria-describedby',shareHint.id);
  if(canShare)shareHint.hidden=true;else setI18nText(shareHint,()=>t('此浏览器不支持分享 PDF 文件，请保存 PDF 后发送。'));
  actions.append(save,share);header.append(back,title,actions);tools.append(smaller,zoomLabel,larger,fit);
  const messages=document.createElement('div');messages.className='pdf-preview-messages';messages.append(status,shareHint,error,retry);
  const scroller=document.createElement('div'),pages=document.createElement('div');scroller.className='pdf-preview-scroll';scroller.tabIndex=0;scroller.setAttribute('role','region');scroller.setAttribute('aria-label',t('PDF 全部页面'));pages.className='pdf-preview-pages';scroller.append(pages);root.append(header,tools,messages,scroller);
  const background=new Map(),bodyProperties=['overflow','position','top','left','right','width'],bodyStyle=Object.fromEntries(bodyProperties.map(key=>[key,document.body.style[key]])),htmlOverflow=document.documentElement.style.overflow;
  const hideBackground=node=>{if(node===root||node.nodeType!==1||background.has(node))return;background.set(node,{inert:node.getAttribute('inert'),hidden:node.getAttribute('aria-hidden')});node.setAttribute('inert','');node.setAttribute('aria-hidden','true');};
  [...document.body.children].forEach(hideBackground);document.body.append(root);
  const bodyObserver=new MutationObserver(records=>{for(const record of records)for(const node of record.addedNodes)hideBackground(node);});bodyObserver.observe(document.body,{childList:true});
  Object.assign(document.body.style,{overflow:'hidden',position:'fixed',top:-scrollY+'px',left:-scrollX+'px',right:'0',width:'100%'});document.documentElement.style.overflow='hidden';
  let closed=false,sharing=false,saving=false,rendererGeneration=0,zoom=1,loadingTask=null,pdf=null,observer=null,rows=[],queue=[],pumping=false,resizeTimer=null,defaultRatio=210/297;
  let cancelRenderer=()=>{},cancelLayout=()=>{},rendererInterrupted=new Promise(()=>{}),layoutInterrupted=new Promise(()=>{});
  const resetRendererWait=()=>{cancelRenderer(abort());rendererInterrupted=new Promise((_,reject)=>{cancelRenderer=reject;});rendererInterrupted.catch(()=>{});};
  const resetLayoutWait=()=>{cancelLayout(abort());layoutInterrupted=new Promise((_,reject)=>{cancelLayout=reject;});layoutInterrupted.catch(()=>{});};
  let interrupt;const interrupted=new Promise((_,reject)=>{interrupt=reject;});interrupted.catch(()=>{});
  const wait=promise=>Promise.race([promise,interrupted,rendererInterrupted]);
  const waitRender=promise=>Promise.race([promise,interrupted,rendererInterrupted,layoutInterrupted]);
  const alive=run=>{if(closed||run!==rendererGeneration)throw abort();};
  const cssWidth=()=>Math.max(1,Math.min(1120,(scroller.clientWidth||window.innerWidth||1024)-32))*zoom;
  const clearError=()=>{error.textContent='';};
  function release(row){if(row.canvas){row.canvas.width=0;row.canvas.height=0;row.canvas.remove();row.canvas=null;}if(row.page){safely(()=>row.page.cleanup());row.page=null;}}
  function stopRenderer(){
    rendererGeneration++;resetRendererWait();resetLayoutWait();observer?.disconnect();observer=null;queue=[];
    for(const row of rows){row.token++;safely(()=>row.renderTask?.cancel());row.renderTask=null;release(row);}
    if(loadingTask)safely(()=>loadingTask.destroy());else if(pdf)safely(()=>pdf.destroy());loadingTask=null;pdf=null;rows=[];pages.replaceChildren();
  }
  function restoreFocus(){
    const original=previousFocus?.isConnected&&!previousFocus.disabled?previousFocus:focusId?document.getElementById(focusId):null;
    if(original?.focus){original.focus({preventScroll:true});return;}
    const fallback=document.querySelector('main')||document.getElementById('app')||document.body,prior=fallback.getAttribute('tabindex');fallback.setAttribute('tabindex','-1');fallback.focus({preventScroll:true});if(prior===null)fallback.removeAttribute('tabindex');else fallback.setAttribute('tabindex',prior);
  }
  function dispose(reason='close'){
    if(closed)return;closed=true;interrupt(abort());stopRenderer();clearTimeout(resizeTimer);bodyObserver.disconnect();
    root.removeEventListener('click',click);document.removeEventListener('keydown',keydown,true);document.removeEventListener('focusin',focusin,true);window.removeEventListener('popstate',popstate,true);window.removeEventListener('pagehide',pagehide);window.removeEventListener('resize',resize);window.visualViewport?.removeEventListener('resize',resize);scroller.removeEventListener('scroll',visibleFallback);
    root.remove();for(const [node,prior]of background){if(prior.inert===null)node.removeAttribute('inert');else node.setAttribute('inert',prior.inert);if(prior.hidden===null)node.removeAttribute('aria-hidden');else node.setAttribute('aria-hidden',prior.hidden);}background.clear();
    Object.assign(document.body.style,bodyStyle);document.documentElement.style.overflow=htmlOverflow;safely(()=>window.scrollTo(scrollX,scrollY));if(reason!=='replace'&&reason!=='pagehide')safely(restoreFocus);
    if(activeViewer===controller)activeViewer=null;
    if(historyOwned&&reason==='close')leaveHistory(id,baseState,url);
  }
  const focusables=()=>[...root.querySelectorAll('button:not(:disabled),[tabindex="0"]')].filter(node=>!node.hidden&&!node.closest('[hidden]'));
  function focusin(event){if(!closed&&!root.contains(event.target))back.focus({preventScroll:true});}
  function keydown(event){
    if(closed)return;if(event.key==='Escape'){event.preventDefault();event.stopImmediatePropagation();dispose();return;}
    if(event.key!=='Tab')return;const nodes=focusables(),first=nodes[0]||root,last=nodes.at(-1)||root,current=document.activeElement;
    if(event.shiftKey&&(current===first||!root.contains(current))){event.preventDefault();last.focus();}else if(!event.shiftKey&&(current===last||!root.contains(current))){event.preventDefault();first.focus();}
  }
  function popstate(event){if(marker(event.state)!==id){if(historyOwned&&location.href===url&&sameHistoryState(event.state,baseState))event.stopImmediatePropagation();dispose('back');}}
  function pagehide(){dispose('pagehide');}
  function geometry(row){const width=cssWidth();row.host.style.width=width+'px';row.host.style.height=width*(row.ratio||defaultRatio)+'px';}
  function enqueue(row){if(closed||!row.wanted||row.state==='ready'||row.state==='queued'||row.state==='rendering')return;row.state='queued';queue.push(row);void pump();}
  async function renderPage(row){
    const run=rendererGeneration,token=++row.token;row.state='rendering';let canvas=null,page=null,renderTask=null;
    try{
      page=await waitRender(pdf.getPage(row.index).then(value=>{if(closed||run!==rendererGeneration||token!==row.token){safely(()=>value.cleanup());throw abort();}return value;}));alive(run);if(token!==row.token)throw abort();
      row.page=page;const natural=page.getViewport({scale:1});row.ratio=natural.height/natural.width;geometry(row);
      const target=cssWidth()/natural.width*Math.min(2,window.devicePixelRatio||1),scale=Math.min(target,Math.sqrt(4000000/(natural.width*natural.height)),8192/Math.max(natural.width,natural.height));
      const viewport=page.getViewport({scale});canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.ceil(viewport.width));canvas.height=Math.max(1,Math.ceil(viewport.height));canvas.setAttribute('role','img');canvas.setAttribute('aria-label',t('PDF 第 {0} 页',[row.index]));
      const context=canvas.getContext('2d');if(!context)throw new Error();row.canvas=canvas;
      renderTask=page.render({canvasContext:context,viewport,background:'rgb(255,255,255)'});row.renderTask=renderTask;await waitRender(renderTask.promise);alive(run);if(token!==row.token||!row.wanted)throw abort();
      row.host.replaceChildren(canvas);row.state='ready';row.host.dataset.rendered='true';
    }catch(failure){
      if(canvas){canvas.width=0;canvas.height=0;canvas.remove();}
      if(!closed&&run===rendererGeneration&&token===row.token){row.state='idle';if(failure.name!=='AbortError'&&failure.name!=='RenderingCancelledException'){row.state='error';setI18nText(row.placeholder,()=>t('第 {0} 页暂时无法显示，可重试预览。',[row.index]));retry.hidden=false;}}
    }finally{if(row.renderTask===renderTask)row.renderTask=null;if(row.state!=='ready'){if(row.canvas===canvas)row.canvas=null;safely(()=>page?.cleanup());if(row.page===page)row.page=null;}}
  }
  async function pump(){if(pumping||closed)return;pumping=true;try{while(queue.length&&!closed){const row=queue.shift();if(row.state!=='queued'||!row.wanted)continue;await renderPage(row);}}finally{pumping=false;}}
  function wanted(row,value){row.wanted=value;if(value)enqueue(row);else if(row.state==='ready'){release(row);row.state='idle';delete row.host.dataset.rendered;row.host.replaceChildren(row.placeholder);}}
  function visibleFallback(){if(closed||observer)return;const bounds=scroller.getBoundingClientRect();for(const row of rows){const rect=row.host.getBoundingClientRect();wanted(row,rect.bottom>=bounds.top-300&&rect.top<=bounds.bottom+300);}}
  function relayout(){
    if(closed)return;resetLayoutWait();zoomLabel.textContent=Math.round(zoom*100)+'%';smaller.disabled=zoom<=.5;larger.disabled=zoom>=3;
    for(const row of rows){row.token++;safely(()=>row.renderTask?.cancel());row.renderTask=null;release(row);row.state='idle';delete row.host.dataset.rendered;row.host.replaceChildren(row.placeholder);geometry(row);}
    queue=[];for(const row of rows)if(row.wanted)enqueue(row);visibleFallback();
  }
  function resize(){clearTimeout(resizeTimer);resizeTimer=setTimeout(relayout,100);}
  async function start(){
    stopRenderer();const run=rendererGeneration;retry.hidden=true;clearError();setI18nText(status,()=>t('正在载入 PDF…'));
    try{
      const [pdfjs,buffer]=await wait(Promise.all([loadPDFJS(),shareFile.arrayBuffer()]));alive(run);
      pdfjs.GlobalWorkerOptions.workerSrc='/public/vendor/pdfjs/pdf.worker.min.mjs';
      // Pass a dedicated copy. Never transfer bytes used to construct/share File.
      const task=pdfjs.getDocument({data:new Uint8Array(buffer).slice(),disableFontFace:true,isEvalSupported:false,useWasm:false,useSystemFonts:true,cMapUrl:'/public/vendor/pdfjs/cmaps/',cMapPacked:true,standardFontDataUrl:'/public/vendor/pdfjs/standard_fonts/'});loadingTask=task;
      pdf=await wait(task.promise.then(value=>{if(closed||run!==rendererGeneration){safely(()=>value.destroy());throw abort();}return value;}));alive(run);
      if(!Number.isSafeInteger(pdf.numPages)||pdf.numPages<1)throw new Error();
      const pageCount=pdf.numPages;setI18nText(status,()=>t('共 {0} 页',[pageCount]));const fragment=document.createDocumentFragment();
      for(let index=1;index<=pdf.numPages;index++){
        const host=document.createElement('section'),placeholder=document.createElement('p');host.className='pdf-preview-page';host.dataset.pdfPage=String(index);host.setAttribute('aria-label',t('PDF 第 {0} 页',[index]));placeholder.className='pdf-preview-page-placeholder';setI18nText(placeholder,()=>t('第 {0} 页',[index]));host.append(placeholder);
        const row={index,host,placeholder,ratio:defaultRatio,token:0,wanted:false,state:'idle',canvas:null,page:null,renderTask:null};geometry(row);rows.push(row);fragment.append(host);
      }
      pages.append(fragment);
      if(typeof IntersectionObserver==='function'){observer=new IntersectionObserver(entries=>{for(const entry of entries){const row=rows[Number(entry.target.dataset.pdfPage)-1];if(row?.host===entry.target)wanted(row,entry.isIntersecting);}},{root:scroller,rootMargin:'300px 0px'});for(const row of rows)observer.observe(row.host);}
      else visibleFallback();
      // Paint page one immediately; subsequent pages render as they approach view.
      wanted(rows[0],true);return true;
    }catch(failure){if(!closed&&run===rendererGeneration){setI18nText(error,()=>t('PDF 预览加载失败，仍可保存或分享完整 PDF。'));setI18nText(status,()=>t('完整 PDF 文件已保留'));retry.hidden=false;}return false;}
  }
  function sharePDF(){
    if(closed||sharing||!canShare)return;sharing=true;share.disabled=true;clearError();setI18nText(share,()=>t('分享中…'));
    let result;
    try{result=navigator.share({files:[shareFile]});}catch(failure){result=Promise.reject(failure);}
    Promise.resolve(result).catch(failure=>{if(!closed&&failure.name!=='AbortError')setI18nText(error,()=>t('分享未完成，请重试或保存 PDF 后发送。'));}).finally(()=>{sharing=false;if(!closed){share.disabled=!canShare;setI18nText(share,()=>t('分享 PDF'));}});
  }
  function savePDF(){
    if(closed||saving)return;saving=true;save.disabled=true;setI18nText(save,()=>t('保存中…'));clearError();let result;
    try{result=download(name,shareFile,'application/pdf');}catch(failure){result=Promise.reject(failure);}
    Promise.resolve(result).catch(()=>{if(!closed)setI18nText(error,()=>t('PDF 保存未完成，请重试。'));}).finally(()=>{saving=false;if(!closed){save.disabled=false;setI18nText(save,()=>t('保存 PDF'));}});
  }
  function click(event){const action=event.target.closest?.('[data-pdf-action]')?.dataset.pdfAction;if(!action||closed)return;event.preventDefault();event.stopPropagation();if(action==='close')dispose();else if(action==='share')sharePDF();else if(action==='save')savePDF();else if(action==='retry')void start();else{zoom=action==='fit'?1:Math.max(.5,Math.min(3,zoom+(action==='zoom-in' ? .25 : -.25)));relayout();}}
  root.addEventListener('click',click);document.addEventListener('keydown',keydown,true);document.addEventListener('focusin',focusin,true);window.addEventListener('popstate',popstate,true);window.addEventListener('pagehide',pagehide);window.addEventListener('resize',resize);window.visualViewport?.addEventListener('resize',resize);scroller.addEventListener('scroll',visibleFallback,{passive:true});
  const controller={close:()=>dispose(),get closed(){return closed;},get element(){return root;},ready:null,replace(){const handoff={focus:previousFocus,state:baseState,historyOwned:historyOwned&&marker(history.state)===id};dispose('replace');return handoff;}};
  activeViewer=controller;back.focus({preventScroll:true});controller.ready=start();return controller;
}
