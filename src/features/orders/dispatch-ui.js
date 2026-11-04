import {isImageFile,IMAGE_ACCEPT,fileBytes} from '../../ui/image-file.js';
import {t,tx,ta,translatedError} from '../../i18n/index.js';
import {dispatchCatalogue,dispatchRowsToOrder} from '../../shared/dispatch-order.js';
import {dispatchRowPrice,hasDispatchPrice} from '../../shared/dispatch-price.js';
import {orderSettlement} from '../../shared/settlement-data.js';
import {DOCUMENT_TEMPLATES,documentTemplate,documentRecords} from '../../shared/document-templates.js';

export function createDispatchUI(ctx) {
  const {model,ui,principal,escape:esc,button,icon,money,request,render,modal,closeOverlay}=ctx;
  const storageKey='kuraflow-dispatch:'+JSON.stringify([principal?.tenantId||'local',principal?.userId||'local']);
  const fresh=()=>({storeId:'',deliveryDate:ctx.today,documentTemplate:'general',text:'',note:'',attachments:[],rows:[],warnings:[],acknowledged:false,requestId:null,saved:null,catalogue:null});
  let draft=fresh();try{const saved=JSON.parse(sessionStorage.getItem(storageKey)||'null');if(saved&&Array.isArray(saved.rows)&&Array.isArray(saved.attachments))draft={...draft,...saved};}catch{}
  draft.documentTemplate=documentTemplate(draft.documentTemplate);
  let busy='',error='',status=null,statusPending=false,controller=null,featureEnabled=true;
  const persist=()=>{try{sessionStorage.setItem(storageKey,JSON.stringify(draft));}catch{}};
  const refresh=()=>{if(ui.page==='dispatch')render();};
  const resetReceipt=()=>{draft.requestId=null;draft.confirmBody=null;draft.saved=null;persist();};
  const catalogue=()=>!draft.storeId||!model.getStore(draft.storeId)||model.getStore(draft.storeId).deletedAt?[]:draft.catalogue||dispatchCatalogue(model,draft.storeId);
  const showError=err=>{error=translatedError(err?.message||String(err));refresh();};
  async function checkConnection(){if(statusPending)return;statusPending=true;try{status=await request('/api/flow/dispatch/status');}catch(err){status={available:false,enabled:false,message:err.message};}finally{statusPending=false;refresh();}}
  const valid=()=>{
    if(!draft.storeId||!draft.deliveryDate)throw new Error('请选择门店和配送日期。');
    if(!model.getStore(draft.storeId)||model.getStore(draft.storeId).deletedAt)throw new Error('请选择有效的门店。');
    if(draft.recognizedInput&&draft.recognizedInput!==JSON.stringify([draft.text,draft.attachments.map(a=>a.id)]))throw new Error('原始内容已更改，请重新识别。');
    if(draft.warnings.length&&!draft.acknowledged||draft.rows.some(row=>row.reason&&!row.reviewed))throw new Error('请先核对识别提醒。');
    return dispatchRowsToOrder(draft.rows,catalogue());
  };
  const options=()=>model.getStores().filter(s=>!s.deletedAt).map(s=>`<option value="${esc(s.id)}" ${draft.storeId===s.id?'selected':''}>${esc(s.name)}</option>`).join('');
  const templateField=()=>`<label class="dispatch-template"><span>${tx('纳品书模板')}</span><select class="input" data-dispatch-field="documentTemplate" ${ta('aria-label','纳品书模板')}>${DOCUMENT_TEMPLATES.map(template=>`<option value="${template.id}" ${draft.documentTemplate===template.id?'selected':''}>${tx(template.label)}</option>`).join('')}</select></label>`;
  const templateNote=()=>tx(draft.documentTemplate==='beverage-split'?'饮品与其他商品分开导出，空分组不生成。':'全部商品生成一份纳品书。');
  const rowPrice=(row,quote)=>{try{return dispatchRowPrice(row,quote);}catch{return null;}};
  const taxLabel=quote=>{
    const basis=quote?.taxBasis,rate=quote?.taxRate;
    if(!['inclusive','exclusive'].includes(basis))return tx('税率待确认');
    return tx(basis==='inclusive'?'含税':'未税')+' · '+(rate!==null&&rate!==undefined&&Number.isFinite(Number(rate))?esc(Number((Number(rate)*100).toFixed(6)))+'%':tx('税率待确认'));
  };
  function taxSummary(record){
    if(!record.lines.length)return '';
    const missing=[...new Set(record.lines.filter(line=>line.price!==null&&line.tax===null).map(line=>line.name))];
    return `<div class="dispatch-tax-summary">${record.taxGroups.map(group=>`<div><span>${tx(record.taxUnknown?'已确认消费税（{0}%）':'消费税（{0}%）',[Number((group.rate*100).toFixed(6))])}</span><b>${money(group.tax)}</b></div>`).join('')}<div><span>${tx('含税合计')}</span><b>${record.gross===null?tx('待确认'):money(record.gross)}</b></div>${missing.length?`<p>${tx('以下商品税率未确认：{0}',[esc(missing.join('、'))])}</p>`:''}</div>`;
  }
  function previewSettlement(){
    const products=catalogue(),groups=new Map();
    for(const row of draft.rows){
      const product=products.find(p=>p.id===row.productId),quote=product?.units.find(q=>q.unit===row.unit),price=rowPrice(row,quote),qty=Number(row.qty);
      const line={productId:row.productId,productName:row.overrideName??product?.name??row.source??'—',unit:row.unit,price:qty>0?price:null,qty:qty>0?qty:0,taxBasis:quote?.taxBasis,taxRate:quote?.taxRate};
      const key=JSON.stringify([line.productId,line.unit,line.price,line.taxBasis,line.taxRate]);
      if(groups.has(key))groups.get(key).qty=Math.round((groups.get(key).qty+line.qty)*1000)/1000;else groups.set(key,line);
    }
    return orderSettlement(model,{storeId:draft.storeId,items:[...groups.values()]});
  }
  function totalHTML(){
    const record=previewSettlement();
    return `<span>${tx(record.unpriced?'已知货品金额':'货品金额')}</span><strong>${money(record.amount)}</strong>${taxSummary(record)}`;
  }
  function updateQuantity(el){
    const row=draft.rows[Number(el.dataset.index)],quote=catalogue().find(p=>p.id===row.productId)?.units.find(q=>q.unit===row.unit),amount=el.closest('.dispatch-line')?.querySelector('.dispatch-amount strong');
    const price=rowPrice(row,quote);if(amount)amount.textContent=price!=null&&Number(row.qty)>0?money(Math.round(price*Number(row.qty)*100)/100):'—';
    const reset=el.closest('.dispatch-line')?.querySelector('[data-action="dispatch-reset-price"]');if(reset)reset.hidden=!hasDispatchPrice(row);
    const total=document.querySelector('.dispatch-review-total');if(total)total.innerHTML=totalHTML();
  }
  function rowHTML(row,index) {
    const products=catalogue(),product=products.find(p=>p.id===row.productId),quote=product?.units.find(q=>q.unit===row.unit);
    const price=rowPrice(row,quote),amount=price!=null&&Number(row.qty)>0?Math.round(price*Number(row.qty)*100)/100:null;
    return `<article class="dispatch-line" data-dispatch-row="${index}"><div class="dispatch-source"><span>${esc(row.source||t('手动补充'))}</span><button type="button" class="text-button" data-action="dispatch-remove-row" data-index="${index}" ${ta('aria-label','删除第 {0} 行',[index+1])}>${tx('删除')}</button></div>
    <div class="dispatch-product"><label><span>${tx('目录商品 / 规格')}</span><select class="input" data-dispatch-field="productId" data-index="${index}" ${ta('aria-label','第 {0} 行商品',[index+1])}><option value="">${tx('选择商品')}</option>${products.map(p=>`<option value="${esc(p.id)}" ${p.id===row.productId?'selected':''}>${esc(p.name)}${p.spec?' · '+esc(p.spec):''}</option>`).join('')}</select></label><label><span>${tx('本次品名')}</span><input class="input" maxlength="120" data-dispatch-field="overrideName" data-index="${index}" value="${esc(row.overrideName??product?.name??'')}" ${!product?'disabled':''} ${ta('aria-label','第 {0} 行本次品名',[index+1])}></label></div>
    <label class="dispatch-unit"><span>${tx('单位')}</span><select class="input" data-dispatch-field="unit" data-index="${index}" ${ta('aria-label','第 {0} 行单位',[index+1])}><option value="">—</option>${(product?.units||[]).map(q=>`<option value="${esc(q.unit)}" ${q.unit===row.unit?'selected':''}>${tx(q.unit)}</option>`).join('')}</select></label>
    <label class="dispatch-qty"><span>${tx('数量')}</span><input class="input" type="number" min="0.001" step="${row.unit==='KG'?'0.001':'1'}" inputmode="decimal" data-dispatch-field="qty" data-index="${index}" value="${esc(row.qty??'')}" ${ta('aria-label','第 {0} 行数量',[index+1])}></label>
    <div class="dispatch-price"><label><span>${tx('单价')}</span><input class="input" type="number" min="0" max="1000000000" step="0.01" inputmode="decimal" data-dispatch-field="overridePrice" data-index="${index}" value="${esc(hasDispatchPrice(row)?row.overridePrice:quote?.price??'')}" ${!quote?'disabled':''} ${ta('aria-label','第 {0} 行本次单价',[index+1])} ${ta('placeholder','待报价')}></label><small>${taxLabel(quote)}</small><div class="dispatch-price-reset"><button type="button" class="text-button" data-action="dispatch-reset-price" data-index="${index}" ${hasDispatchPrice(row)?'':'hidden'}>${tx('恢复报价')}</button></div></div><div class="dispatch-amount"><span>${tx('金额')}</span><strong>${amount===null?'—':money(amount)}</strong></div>
    ${row.reason?`<div class="dispatch-row-warning"><span>${esc(row.reason)}</span><label><input type="checkbox" data-dispatch-field="reviewed" data-index="${index}" ${row.reviewed?'checked':''}>${tx('核对无误')}</label></div>`:''}</article>`;
  }
  function receipt() {
    const order=draft.saved,record=orderSettlement(model,order),documents=documentRecords(record,draft.documentTemplate);
    return `<section class="section-card dispatch-receipt"><header><span class="dispatch-saved-icon">${icon('check')}</span><div><h2>${tx('货单已保存')}</h2><p>${esc(record.store.name)} · ${esc(order.deliveryDate)} · ${esc(order.id)}</p></div></header><div class="dispatch-saved-lines">${record.lines.map(line=>`<div><span>${esc(line.name)} <small>${line.qty} ${tx(line.unit)}</small></span><strong>${money(line.total)}</strong></div>`).join('')}</div><div class="dispatch-total"><span>${tx('货品金额')}</span><strong>${money(record.amount)}</strong></div>${taxSummary(record)}<p class="dispatch-help">${tx('已进入待配货，同店同配送日会自动汇总。')}</p>
    <fieldset class="dispatch-documents" ${busy?'disabled':''}>${templateField()}<p class="dispatch-help">${templateNote()}</p>
    ${draft.documentTemplate==='beverage-split'?`<div class="dispatch-document-list">${documents.map(({kind,label,record:part})=>`<div><span><strong>${tx(label)}</strong><small>${tx('{0} 项商品',[part.lines.length])} · ${money(part.amount)}</small></span><div class="dispatch-document-actions">${button(tx('打印'),'dispatch-print-part','secondary',`data-kind="${kind}"`,'printer')}${button(tx('导出 PDF'),'dispatch-export-part','secondary',`data-kind="${kind}"`,'download')}</div></div>`).join('')}</div>`:''}
    <footer>${button(tx('查看货单'),'order-detail','secondary',`data-id="${esc(order.id)}"`)}${button(documents.length>1?tx('打印全部'):tx('打印'),'dispatch-print','secondary','','printer')}${button(documents.length>1?tx('下载全部（ZIP）'):tx('导出纳品书'),'dispatch-export','primary','','download')}${button(tx('新开一单'),'dispatch-new','secondary','','plus')}</footer></fieldset></section>`;
  }
  function page() {
    if(ui.role!=='admin')return '';
    if(!status&&!statusPending)queueMicrotask(checkConnection);
    const heading=ctx.titleHeading(tx('开货纳品'),'');
    if(draft.saved)return heading+receipt()+(error?`<p class="dispatch-error" role="alert">${esc(error)}</p>`:'');
    const connected=status?.available===true,enabled=status?.enabled===true;
    return heading+`<div class="dispatch-workspace"><section class="section-card dispatch-input"><header class="section-header"><h2 class="section-title">${tx('原始内容')}</h2>${button(tx('清空'),'dispatch-clear','ghost')}</header><fieldset ${busy||draft.uncertain?'disabled':''}>
      <div class="dispatch-targets"><label><span>${tx('选择门店')}</span><select class="input" data-dispatch-field="storeId" ${ta('aria-label','选择门店')}><option value="">${tx('选择门店')}</option>${options()}</select></label><label><span>${tx('配送日期')}</span><input class="input" type="date" data-dispatch-field="deliveryDate" value="${esc(draft.deliveryDate)}" ${ta('aria-label','配送日期')}></label>${templateField()}</div><p class="dispatch-template-note">${templateNote()}</p>
      <label class="dispatch-text"><span>${tx('订货文字')}</span><textarea class="input" rows="8" maxlength="6000" data-dispatch-field="text" ${ta('placeholder','粘贴聊天中的商品、数量和单位')} ${ta('aria-label','订货文字')}>${esc(draft.text)}</textarea></label>
      <input id="dispatch-files" type="file" accept="${IMAGE_ACCEPT},.pdf,.txt" multiple hidden><button type="button" class="dispatch-upload" data-action="dispatch-upload">${icon('plus')}<span>${tx('上传截图或 PDF')}</span><small>${tx('可拖入图片，或直接粘贴截图')}</small><small>${tx('最多 3 份，每份 10 MB')}</small></button>
      <div class="dispatch-attachments">${draft.attachments.map((a,i)=>`<div><button type="button" class="dispatch-file" data-action="dispatch-attachment" data-index="${i}">${a.kind==='image'?`<img src="/api/flow/dispatch/attachments/${esc(a.id)}/parts/0" alt="">`:icon('clipboard')}<span>${esc(a.name)}</span></button><button type="button" class="icon-button" data-action="dispatch-remove-attachment" data-index="${i}" ${ta('aria-label','移除附件 {0}',[esc(a.name)])}>${icon('close')}</button></div>`).join('')}</div>
      <div class="dispatch-model"><span>${connected?'Flow · '+esc(status.modelName||status.model):esc(translatedError(status?.message||t('正在检查模型连接…')))}</span><button type="button" class="icon-button" data-action="dispatch-connection" ${ta('aria-label','检查连接')}>${icon('refresh')}</button></div>
      ${button(tx(draft.rows.length?'重新识别':'开始识别'),'dispatch-recognize','primary',connected?'':'disabled')}
      </fieldset>${busy?`<div class="dispatch-progress" role="status"><i></i><span>${tx(busy)}</span>${busy==='识别商品与数量…'?button(tx('停止'),'dispatch-stop','ghost'):''}</div>`:''}</section>
      <section class="section-card dispatch-review"><header class="section-header"><h2 class="section-title">${tx('货单明细')}</h2>${button(tx('添加货品'),'dispatch-add-row','ghost',busy||!draft.storeId?'disabled':'','plus')}</header>
      ${draft.warnings.length?`<div class="dispatch-warnings"><ul>${draft.warnings.map(w=>`<li>${esc(w)}</li>`).join('')}</ul><label><input type="checkbox" data-dispatch-field="acknowledged" ${draft.acknowledged?'checked':''} ${busy?'disabled':''}>${tx('已核对以上提醒')}</label></div>`:''}
      <p class="dispatch-price-note">${tx('品名与单价修改仅用于本次货单，不修改商品目录或报价。')}</p><fieldset ${busy||draft.uncertain?'disabled':''}><div class="dispatch-lines">${draft.rows.length?draft.rows.map(rowHTML).join(''):`<div class="dispatch-empty">${icon('clipboard')}<strong>${tx('等待整理货单')}</strong><p>${tx('识别后核对商品、单位和数量，再保存。')}</p></div>`}</div>
      <label class="dispatch-note"><span>${tx('配送备注')}</span><textarea class="input" rows="2" maxlength="1000" data-dispatch-field="note">${esc(draft.note)}</textarea></label>
      <footer class="dispatch-save"><div class="dispatch-review-total">${totalHTML()}</div>${button(tx('核对并保存'),'dispatch-review','primary',!draft.rows.length||!enabled?'disabled':'')}</footer><p class="dispatch-save-note">${tx('保存后进入待配货')}</p></fieldset></section></div>${draft.uncertain?`<div class="dispatch-recovery" role="status"><span>${tx('保存结果待确认，请重试确认。')}</span>${button(tx('重试保存'),'dispatch-retry-save','secondary')}</div>`:''}${error?`<p class="dispatch-error" role="alert">${esc(error)}</p>`:''}`;
  }
  async function upload(files) {
    if(!files.length||busy||draft.saved||draft.uncertain||!featureEnabled||status?.enabled!==true)return;
    if(files.length+draft.attachments.length>3)throw new Error('最多上传 3 份附件。');
    files=files.map((file,index)=>{
      if(!file.size||file.size>10*1024*1024)throw new Error('请选择不超过 10 MB 的文件。');
      const suffix=({'image/png':'png','image/jpeg':'jpg','image/webp':'webp'})[file.type];
      if(suffix&&!/\.(png|jpe?g|webp)$/i.test(file.name))return new File([file],`image-${Date.now()}-${index+1}.${suffix}`,{type:file.type});
      if(!isImageFile(file)&&! /\.(pdf|txt)$/i.test(file.name))throw new Error(t('请上传 PNG、JPG、WebP、PDF 或 TXT 文件。'));
      return file;
    });
    busy='读取附件…';error='';controller=new AbortController();const signal=controller.signal;
    // Materialize picker-backed files before replacing the file input on iOS.
    try{files=await Promise.all(files.map(async file=>new File([await fileBytes(file)],file.name,{type:file.type})));signal.throwIfAborted();refresh();
      const prepare=ctx.prepareAttachment||(await import('../flow/flow-attachment-reader.js')).prepareFlowAttachment;
      for(const file of files){signal.throwIfAborted();const prepared=await prepare(file,{signal});signal.throwIfAborted();const value=await uploadPrepared(prepared,signal);signal.throwIfAborted();draft.attachments.push(value.attachment);resetReceipt();}
    }finally{busy='';controller=null;refresh();}
  }
  async function uploadPrepared(prepared,signal) {
    try{return await request('/api/flow/dispatch/attachments',prepared,{signal});}
    catch(failure){
      signal.throwIfAborted();
      if(failure.status||!['网络连接中断，请检查网络后重试。','服务器响应未完整接收，请重试。'].includes(failure.message))throw failure;
      // Attachment storage checks the same ID, owner and content digest, so a
      // lost response can be retried once without creating a second attachment.
      return request('/api/flow/dispatch/attachments',prepared,{signal});
    }
  }
  function handleTransfer(event) {
    if(ui.role!=='admin'||ui.page!=='dispatch'||draft.saved||!featureEnabled)return false;
    const target=event.target;
    if(target.closest?.('#overlay-root, .flow-panel')||!target.closest?.('.dispatch-input')&&target!==document.body)return false;
    const zone=document.querySelector('.dispatch-input'),transfer=event.clipboardData||event.dataTransfer;
    if(event.type==='dragleave'){
      if(!zone?.contains(event.relatedTarget))zone?.classList.remove('dispatch-drag-active');
      return false;
    }
    const files=[...(transfer?.files||[])];
    if(!files.length)for(const item of transfer?.items||[])if(item.kind==='file'){const file=item.getAsFile();if(file)files.push(file);}
    const hasFiles=files.length||[...(transfer?.types||[])].includes('Files');
    if(!hasFiles){
      // Some apps expose only an HTML image or a link, not the image bytes.
      // Do not navigate to or fetch that URL on behalf of the attachment tool.
      const html=transfer?.getData?.('text/html')||'',text=transfer?.getData?.('text/plain')||'';
      if(event.type==='drop'&&(/<img\b/i.test(html)||[...(transfer?.types||[])].includes('text/uri-list'))||event.type==='paste'&&!text&&/<img\b/i.test(html)){
        event.preventDefault();zone?.classList.remove('dispatch-drag-active');
        if(!busy&&!draft.uncertain)showError(new Error(t('没有读取到图片，请复制图片或截图后粘贴。')));
        return true;
      }
      return false;
    }
    event.preventDefault();
    if(event.type==='dragenter'||event.type==='dragover'){
      if(transfer)transfer.dropEffect=busy||draft.uncertain?'none':'copy';
      if(!busy&&!draft.uncertain)zone?.classList.add('dispatch-drag-active');
      return true;
    }
    zone?.classList.remove('dispatch-drag-active');
    if(event.type==='drop'||event.type==='paste')void upload(files).catch(err=>{if(err.name!=='AbortError')showError(err);});
    return true;
  }
  function confirmPreview() {
    const values=valid(),products=catalogue();
    const rows=Object.entries(values.cart).map(([id,qty])=>{const p=products.find(p=>p.id===id),q=values.expectedQuotes[id];return {name:values.nameOverrides[id]??p.name,unit:q.unit,qty,price:values.priceOverrides[id]??q.price,total:Math.round(qty*(values.priceOverrides[id]??q.price)*100)/100};});
    draft.confirmBody={storeId:draft.storeId,deliveryDate:draft.deliveryDate,documentTemplate:draft.documentTemplate,text:draft.text,attachments:draft.attachments,rows:structuredClone(draft.rows),note:draft.note,expectedQuotes:values.expectedQuotes};
    draft.requestId ||= crypto.randomUUID();draft.confirmBody.requestId=draft.requestId;persist();
    modal(tx('确认货单'),`<div class="dispatch-confirm"><strong>${esc(model.getStore(draft.storeId)?.name)}</strong><p>${tx('配送日期 {0}',[esc(draft.deliveryDate)])}</p><p>${tx('纳品书模板')}：${tx(DOCUMENT_TEMPLATES.find(template=>template.id===draft.documentTemplate).label)} · ${templateNote()}</p>${rows.map(r=>`<div><span>${esc(r.name)}<small>${r.qty} ${tx(r.unit)} × ${money(r.price)}</small></span><strong>${money(r.total)}</strong></div>`).join('')}${taxSummary(previewSettlement())}<p>${tx('将保存为待配货订单，并按当前库存规则扣减数量。')}</p></div>`,button(tx('返回核对'),'close','secondary')+button(tx('确认保存并导出'),'dispatch-confirm','primary'));
  }
  async function save(el) {
    if(!draft.confirmBody)throw new Error('请先核对货单。');
    busy='保存货单…';error='';el.disabled=true;closeOverlay();refresh();
    try{draft.saved=await model.confirmDispatchOrder(draft.confirmBody);draft.uncertain=false;persist();}
    catch(err){
      try{await model.refresh?.();const saved=model.state.orders.find(o=>o.entryRequestId==='dispatch:'+draft.requestId&&o.createdBy===principal?.userId);if(saved){draft.saved=saved;draft.uncertain=false;persist();}}catch{}
      if(!draft.saved){if(err.status&&err.status<500){draft.requestId=null;draft.confirmBody=null;draft.catalogue=null;draft.uncertain=false;}else draft.uncertain=true;persist();throw err;}
    }
    finally{busy='';refresh();}
    // A PDF error keeps the saved receipt, so retrying export never creates an order.
    const exportButton=document.querySelector('[data-action="dispatch-export"]');
    if(exportButton)await exportSaved(exportButton);
  }
  async function exportSaved(el,kind='',print=false) {
    if(!draft.saved)throw new Error('请先核对货单。');
    const entries=documentRecords(orderSettlement(model,draft.saved),draft.documentTemplate).filter(entry=>!kind||entry.kind===kind);
    busy='生成中…';const fields=document.querySelector('.dispatch-documents');if(fields)fields.disabled=true;
    try{await (print?ctx.printRecords:ctx.exportRecords)(entries,el);}finally{busy='';refresh();}
  }
  async function recognize(){
    if(!draft.storeId||!draft.deliveryDate)throw new Error('请选择门店和配送日期。');
    if(!draft.text.trim()&&!draft.attachments.length)throw new Error('请粘贴订货文字或上传截图。');
    if(draft.rows.length){modal(tx('重新识别'),`<p>${tx('重新识别将替换当前明细，原始内容会保留。')}</p>`,button(tx('取消'),'close','secondary')+button(tx('重新识别'),'dispatch-recognize-confirm','primary'));return;}
    return runRecognition();
  }
  async function runRecognition(){
    closeOverlay();busy='识别商品与数量…';error='';controller=new AbortController();refresh();
    try{const result=await request('/api/flow/dispatch/recognize',{storeId:draft.storeId,deliveryDate:draft.deliveryDate,text:draft.text,attachments:draft.attachments},{signal:controller.signal});
      draft.rows=result.draft.rows;draft.warnings=result.draft.warnings;draft.acknowledged=false;draft.catalogue=result.catalogue;draft.recognizedInput=JSON.stringify([draft.text,draft.attachments.map(a=>a.id)]);resetReceipt();
    }finally{busy='';controller=null;refresh();}
  }
  async function handleAction(action,el){
    if(!action.startsWith('dispatch-'))return false;if(ui.role!=='admin')return true;
    if(busy&&action!=='dispatch-stop')return true;
    if(draft.uncertain&&action!=='dispatch-retry-save')return true;
    error='';
    try{
      if(action==='dispatch-stop'){controller?.abort();return true;}
      if(action==='dispatch-upload')document.querySelector('#dispatch-files')?.click();
      else if(action==='dispatch-attachment'){
        const attachment=draft.attachments[Number(el.dataset.index)];if(!attachment)return true;
        const result=await request('/api/flow/dispatch/attachments/'+attachment.id);
        modal(esc(attachment.name),`<div class="dispatch-source-preview">${result.parts.map(part=>`<section><h3>${esc(part.label)}</h3>${/^\/api\/flow\/dispatch\/attachments\/[a-f0-9-]{36}\/parts\/\d+$/.test(part.imageUrl||'')?`<img src="${esc(part.imageUrl)}" alt="${esc(part.label)}">`:''}${part.text?`<pre>${esc(part.text)}</pre>`:''}</section>`).join('')}</div>`,button(tx('关闭'),'close','secondary'));
      }
      else if(action==='dispatch-connection')await checkConnection();
      else if(action==='dispatch-recognize')await recognize();
      else if(action==='dispatch-recognize-confirm')await runRecognition();
      else if(action==='dispatch-remove-attachment'){draft.attachments.splice(Number(el.dataset.index),1);resetReceipt();refresh();}
      else if(action==='dispatch-reset-price'){delete draft.rows[Number(el.dataset.index)].overridePrice;resetReceipt();refresh();}
      else if(action==='dispatch-remove-row'){draft.rows.splice(Number(el.dataset.index),1);resetReceipt();refresh();}
      else if(action==='dispatch-add-row'){draft.rows.push({source:'',productId:'',unit:'',qty:null,reason:'',reviewed:true});resetReceipt();refresh();}
      else if(action==='dispatch-review')confirmPreview();
      else if(action==='dispatch-confirm')await save(el);
      else if(action==='dispatch-retry-save')await save(el);
      else if(action==='dispatch-export')await exportSaved(el);
      else if(action==='dispatch-export-part')await exportSaved(el,el.dataset.kind);
      else if(action==='dispatch-print')await exportSaved(el,'',true);
      else if(action==='dispatch-print-part')await exportSaved(el,el.dataset.kind,true);
      else if(action==='dispatch-clear')modal(tx('清空货单草稿'),`<p>${tx('清空当前文字、附件和明细？已保存的订单不受影响。')}</p>`,button(tx('取消'),'close','secondary')+button(tx('清空'),'dispatch-new','primary'));
      else if(action==='dispatch-new'){closeOverlay();draft=fresh();persist();refresh();}
    }catch(err){if(err?.name==='AbortError'){error='';refresh();}else showError(err);}return true;
  }
  function handleInput(el){
    const key=el.dataset?.dispatchField;if(!key||busy||draft.saved||draft.uncertain)return false;
    if(['text','note'].includes(key)){draft[key]=el.value;resetReceipt();return true;}
    if(key==='overrideName'){draft.rows[Number(el.dataset.index)].overrideName=el.value;resetReceipt();return true;}
    if(key==='qty'||key==='overridePrice'){draft.rows[Number(el.dataset.index)][key]=el.value;resetReceipt();updateQuantity(el);return true;}
    return false;
  }
  async function handleChange(el){
    if(el.id==='dispatch-files'){const files=[...el.files];if(!busy)try{await upload(files);}catch(err){showError(err);}finally{el.value='';}return true;}
    const key=el.dataset?.dispatchField;if(!key)return false;if(busy||draft.uncertain)return true;
    if(key==='documentTemplate'){draft.documentTemplate=documentTemplate(el.value);error='';if(!draft.saved)resetReceipt();else persist();refresh();return true;}
    if(draft.saved)return true;
    if(key==='storeId') {draft.storeId=el.value;draft.catalogue=null;for(const row of draft.rows){delete row.overridePrice;row.reviewed=false;row.reason=t('门店已更改，请重新核对。');}}
    else if(key==='deliveryDate')draft.deliveryDate=el.value;
    else if(key==='acknowledged')draft.acknowledged=el.checked;
    else if(['productId','unit','qty','overridePrice','overrideName','reviewed'].includes(key)){const row=draft.rows[Number(el.dataset.index)];if((key==='productId'||key==='unit')&&row[key]!==el.value)delete row.overridePrice;row[key]=key==='reviewed'?el.checked:el.value;if(key==='productId'){row.unit='';delete row.overrideName;}if(key==='overrideName'){resetReceipt();return true;}if(key==='qty'||key==='overridePrice'){resetReceipt();updateQuantity(el);return true;}}
    else if(['text','note'].includes(key)){draft[key]=el.value;}
    resetReceipt();refresh();return true;
  }
  function setEnabled(enabled){featureEnabled=enabled;status=null;if(!enabled){controller?.abort();if(ui.page==='dispatch')closeOverlay();}}
  return {page,handleAction,handleChange,handleInput,handleTransfer,setEnabled};
}
