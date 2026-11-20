import {t,tx,ta,translatedError,getLocale} from '../../i18n/index.js';
import {preorderBalance,preorderDeliveryQuantity,preorderLineRegistered,createQuantityLedger,adjustQuantityLedger} from '../../shared/preorder-ledger.js';

export function createPreorderUI(ctx){
  const {model,ui,principal,escape:esc,button,modal}=ctx;
  const storageKey='kuraflow-preorder-pending:'+JSON.stringify([principal?.tenantId||'local',principal?.userId||'local']);
  let storeId='',ledgerId='',mode='list',form={},expectedVersion=null,busy=false,error='',notice='',loadToken=0,historyPending=false,pending=null;
  try{const saved=JSON.parse(sessionStorage.getItem(storageKey)||'null');if(saved&&['createPreorderLedger','adjustPreorderLedger','redeemPreorderLedger'].includes(saved.method)&&Array.isArray(saved.args)&&typeof saved.requestId==='string'&&typeof saved.storeId==='string')pending=saved;}catch{}
  const persist=()=>{try{if(pending)sessionStorage.setItem(storageKey,JSON.stringify(pending));else sessionStorage.removeItem(storageKey);}catch{}};
  const ledgers=()=>Array.isArray(model.state.preorderLedgers)?model.state.preorderLedgers:[];
  const ledger=()=>ledgers().find(row=>row.id===ledgerId&&row.storeId===storeId);
  const products=()=>model.state.products.filter(product=>!product.deletedAt&&!product.catalogueHidden);
  const active=()=>Boolean(document.querySelector('[data-preorder-root]'));
  const previewMeta=()=>({id:'preview-ledger',eventId:'preview-event',actorId:'preview-user',at:new Date().toISOString()});
  const number=value=>Number.isFinite(Number(value))?String(Number(Number(value).toFixed(3))):'—';
  const unitLabel=value=>tx(value||'');
  const stamp=value=>Number.isFinite(Date.parse(value))?new Date(value).toLocaleString(getLocale(),{timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}):'—';
  function summary(row){const value=preorderBalance(row);return `<dl class="preorder-summary"><div><dt>${tx('预购总量')}</dt><dd>${number(value.total)} ${unitLabel(row.unit)}</dd></div><div><dt>${tx('累计调整')}</dt><dd>${value.adjustments>0?'+':''}${number(value.adjustments)} ${unitLabel(row.unit)}</dd></div><div><dt>${tx('累计领用')}</dt><dd>${number(value.redeemed)} ${unitLabel(row.unit)}</dd></div><div><dt>${tx('剩余数量')}</dt><dd>${number(value.remaining)} ${unitLabel(row.unit)}</dd></div></dl>`;}
  function listHTML(){
    const rows=ledgers().filter(row=>row.storeId===storeId);
    return `<div class="preorder-toolbar"><p>${tx('仅记录预购数量，不改变订单金额或库存。')}</p>${button(tx('新增预购'),'preorder-new','secondary',busy||pending?'disabled':'','plus')}</div>${rows.length?`<div class="preorder-table-wrap"><table class="preorder-table"><thead><tr><th>${tx('商品')}</th><th>${tx('累计领用')}</th><th>${tx('剩余数量')}</th><th></th></tr></thead><tbody>${rows.map(row=>{const balance=preorderBalance(row);return `<tr><td><strong>${esc(row.productName||model.getProduct(row.productId)?.name||row.productId)}</strong><small>${tx('预购总量')} ${number(balance.total)} ${unitLabel(row.unit)}${balance.adjustments?` · ${tx('累计调整')} ${balance.adjustments>0?'+':''}${number(balance.adjustments)}`:''}</small><small class="preorder-mobile-used">${tx('累计领用')} ${number(balance.redeemed)} ${unitLabel(row.unit)}</small></td><td>${number(balance.redeemed)} ${unitLabel(row.unit)}</td><td><b>${number(balance.remaining)} ${unitLabel(row.unit)}</b></td><td>${button(tx('查看'),'preorder-detail','ghost',`data-id="${esc(row.id)}"`)}</td></tr>`;}).join('')}</tbody></table></div>`:`<p class="preorder-empty">${tx('尚未建立预购数量台账。')}</p>`}`;
  }
  function createHTML(){
    const product=products().find(row=>row.id===form.productId),units=product?model.getSaleUnits(product.id):[];
    return `<div class="preorder-form"><label><span>${tx('商品')}</span><select class="input" data-preorder-field="productId" ${ta('aria-label','预购商品')}><option value="">${tx('选择商品')}</option>${products().map(row=>`<option value="${esc(row.id)}" ${row.id===form.productId?'selected':''}>${esc(row.name)}${row.spec?' · '+esc(row.spec):''}</option>`).join('')}</select></label><div class="preorder-field-pair"><label><span>${tx('单位')}</span><select class="input" data-preorder-field="unit" ${ta('aria-label','预购单位')}><option value="">—</option>${units.map(row=>`<option value="${esc(row.unit)}" ${row.unit===form.unit?'selected':''}>${unitLabel(row.unit)}</option>`).join('')}</select></label><label><span>${tx('预购总量')}</span><input class="input" type="number" min="${form.unit==='KG'?'0.001':'1'}" step="${form.unit==='KG'?'0.001':'1'}" inputmode="decimal" data-preorder-field="totalQty" value="${esc(form.totalQty||'')}" ${ta('aria-label','预购总量')}></label></div><label><span>${tx('备注（可选）')}</span><textarea class="input" rows="2" maxlength="1000" data-preorder-field="reason">${esc(form.reason||'')}</textarea></label><p class="preorder-help">${tx('单位换算会随本次台账保存。')}</p></div>`;
  }
  function detailHTML(row){
    return `<h3 class="preorder-product">${esc(row.productName||model.getProduct(row.productId)?.name||row.productId)}</h3>${summary(row)}<div class="preorder-actions">${button(tx('登记领用'),'preorder-redeem','primary',busy||pending?'disabled':'')}${button(tx('数量调整'),'preorder-adjust','secondary',busy||pending?'disabled':'')}</div><h3 class="preorder-history-title">${tx('数量记录')}</h3><div class="preorder-event-list">${[...row.events].reverse().map(event=>`<article><div><strong>${tx(({created:'建立预购',adjustment:'数量调整',delivery:'订单领用'})[event.type]||'数量记录')}</strong><span>${event.type==='delivery'?'−':event.type==='adjustment'&&event.quantity>0?'+':''}${number(event.quantity)} ${unitLabel(row.unit)}</span></div><small>${esc(stamp(event.at))}${event.orderId?' · '+esc(event.orderId):''}</small>${event.reason?`<p>${esc(event.reason)}</p>`:''}${event.orderId?`<p>${tx('订单实发 {0} {1}',[number(event.orderQty),unitLabel(event.orderUnit)])}</p>`:''}</article>`).join('')}</div>`;
  }
  function candidates(row){
    return model.state.orders.filter(order=>order.storeId===storeId&&order.stage==='delivered'&&order.isDemo!==true).flatMap(order=>(order.items||[]).flatMap((line,index)=>{
      if(line.productId!==row.productId)return [];
      let amount=null,message='';try{amount=preorderDeliveryQuantity(row,order,index);}catch(failure){message=translatedError(failure.message);}
      if(preorderLineRegistered(ledgers(),order.id,index))message=t('已登记领用');
      return [{key:JSON.stringify([order.id,index]),order,index,amount,message}];
    })).sort((a,b)=>String(b.order.deliveryDate).localeCompare(String(a.order.deliveryDate))||String(a.order.id).localeCompare(String(b.order.id)));
  }
  function redeemHTML(row){
    if(historyPending)return `<p class="preorder-help" role="status">${tx('正在加载完整订单…')}</p>`;
    if(model.reportHistoryReady===false||model.reportHistoryError)return `<p class="preorder-error">${esc(translatedError(model.reportHistoryError||t('历史订单尚未完整加载，请重试。')))}</p>${button(tx('重新加载'),'preorder-reload-history','secondary')}`;
    const rows=candidates(row),selected=rows.find(item=>item.key===form.selection),remaining=preorderBalance(row).remaining;
    return `${summary(row)}<div class="preorder-form"><label><span>${tx('已送达订单商品行')}</span><select class="input" data-preorder-field="selection" ${ta('aria-label','已送达订单商品行')}><option value="">${tx('选择已送达订单')}</option>${rows.map(item=>`<option value="${esc(item.key)}" ${item.key===form.selection?'selected':''} ${item.message?'disabled':''}>${esc(item.order.deliveryDate)} · ${esc(item.order.id)} · ${item.message?esc(item.message):number(item.amount)+' '+t(row.unit)}</option>`).join('')}</select></label>${!rows.length?`<p class="preorder-help">${tx('没有符合条件的已送达订单商品行。')}</p>`:''}${selected&&!selected.message?`<div class="preorder-change-preview"><span>${tx('本次领用')}</span><strong>${number(selected.amount)} ${unitLabel(row.unit)}</strong><span>${tx('登记后剩余')}</span><strong>${number(remaining-selected.amount)} ${unitLabel(row.unit)}</strong></div>`:''}<p class="preorder-help">${tx('仅登记所选订单行的实发数量，同一行只能登记一次。')}</p></div>`;
  }
  function adjustmentHTML(row){
    return `${summary(row)}<div class="preorder-form"><label><span>${tx('数量调整（增加为正，减少为负）')}</span><input class="input" type="number" step="${row.unit==='KG'?'0.001':'1'}" inputmode="decimal" data-preorder-field="quantity" value="${esc(form.quantity||'')}" ${ta('aria-label','数量调整')}></label><label><span>${tx('调整原因')}</span><textarea class="input" rows="3" maxlength="1000" data-preorder-field="reason" ${ta('aria-label','调整原因')}>${esc(form.reason||'')}</textarea></label><p class="preorder-help">${tx('取消、退回或新增承诺均需明确记录原因。')}</p></div>`;
  }
  function pendingHTML(){
    if(!pending)return '';
    return `<div class="preorder-pending" role="status"><span>${tx('预购操作结果待确认，请先核实。')}</span>${button(tx('核实保存结果'),pending.storeId===storeId?'preorder-retry':'preorder-open-pending','secondary',busy?'disabled':'')}</div>`;
  }
  function render(){
    const row=ledger();if(['detail','adjust','redeem'].includes(mode)&&!row){mode='list';error=t('预购台账不存在或已更新。');}
    const content=mode==='create'?createHTML():mode==='detail'?detailHTML(row):mode==='adjust'?adjustmentHTML(row):mode==='redeem'?redeemHTML(row):listHTML();
    const footer=mode==='list'?button(tx('关闭'),'close','secondary'):button(tx('返回台账'),row?'preorder-back-detail':'preorder-list','secondary')+(mode==='create'?button(tx('确认新增'),'preorder-create-save','primary',busy||pending?'disabled':''):mode==='adjust'?button(tx('确认调整'),'preorder-adjust-save','primary',busy||pending?'disabled':''):mode==='redeem'?button(tx('确认登记'),'preorder-redeem-save','primary',busy||pending||historyPending||!form.selection||model.reportHistoryReady===false||model.reportHistoryError?'disabled':''):'');
    modal(tx('预购数量')+' · '+esc(model.getStore(storeId)?.name||storeId),`<div class="preorder-panel" data-preorder-root="${loadToken}">${pendingHTML()}${error?`<p class="preorder-error" role="alert">${esc(error)}</p>`:''}${notice?`<p class="preorder-notice" role="status">${esc(notice)}</p>`:''}<fieldset ${busy||pending?'disabled':''}>${content}</fieldset>${busy?`<p class="preorder-help" role="status">${tx('正在保存数量记录…')}</p>`:''}</div>`,footer);
  }
  async function loadHistory(){await model.loadReportHistory?.();if(model.reportHistoryReady===false&&!model.reportHistoryError)model.reportHistoryError=t('历史订单尚未完整加载，请重试。');}
  async function loadRedeemHistory(){
    const token=loadToken,activeLedger=ledgerId;historyPending=true;render();
    try{await loadHistory();}finally{historyPending=false;if(active()&&token===loadToken&&mode==='redeem'&&ledgerId===activeLedger)render();}
  }
  async function open(id){
    if(!model.getStore(id))throw new Error('请选择有效的门店。');
    storeId=id;ledgerId='';mode='list';form={};error='';notice='';const token=++loadToken;
    modal(tx('预购数量'),`<div class="preorder-panel" data-preorder-root="${token}"><p role="status">${tx('正在加载数量台账…')}</p></div>`,button(tx('关闭'),'close','secondary'));
    try{await loadHistory();}catch(failure){error=translatedError(failure.message);}
    if(token===loadToken&&document.querySelector(`[data-preorder-root="${token}"]`))render();
  }
  async function execute(command){
    pending=command;persist();busy=true;error='';notice='';if(active())render();
    try{
      if(typeof model[command.method]!=='function')throw new Error('预购台账暂不可用，请重试。');
      const result=await model[command.method](...command.args,command.requestId);
      if(!result?.id)throw new Error('服务器响应未完整接收，请重试。');
      pending=null;persist();ledgerId=result.id;mode='detail';form={};notice=t('预购数量已保存');
    }catch(failure){if(failure.status&&failure.status<500){pending=null;persist();}error=translatedError(failure.message);}
    finally{busy=false;if(active())render();}
  }
  const submit=(method,args)=>execute({method,args,requestId:crypto.randomUUID(),storeId});
  async function handleAction(action,el){
    if(!action.startsWith('preorder-'))return false;if(ui.role!=='admin')return true;if(busy)return true;
    if(pending&&!['preorder-open','preorder-retry','preorder-open-pending','preorder-detail','preorder-list','preorder-back-detail'].includes(action))return true;
    error='';notice='';
    try{
      if(action==='preorder-open')await open(el.dataset.store);
      else if(action==='preorder-open-pending')await open(pending.storeId);
      else if(action==='preorder-retry'){if(pending&&pending.storeId===storeId)await execute(pending);}
      else if(action==='preorder-list'){mode='list';ledgerId='';render();}
      else if(action==='preorder-detail'){ledgerId=el.dataset.id;mode='detail';render();}
      else if(action==='preorder-back-detail'){mode='detail';render();}
      else if(action==='preorder-new'){mode='create';ledgerId='';form={productId:'',unit:'',totalQty:'',reason:''};render();}
      else if(action==='preorder-adjust'||action==='preorder-redeem'){const row=ledger();if(!row)throw new Error('预购台账不存在或已更新。');expectedVersion=row.version;mode=action==='preorder-adjust'?'adjust':'redeem';form={quantity:'',reason:'',selection:''};if(mode==='redeem')await loadRedeemHistory();else render();}
      else if(action==='preorder-reload-history')await loadRedeemHistory();
      else if(action==='preorder-create-save'){
        const product=products().find(row=>row.id===form.productId),sale=product&&model.getSaleUnits(product.id).find(row=>row.unit===form.unit);
        if(!product||!sale)throw new Error('请选择有效的预购商品和单位。');
        const value={storeId,productId:product.id,unit:form.unit,totalQty:Number(form.totalQty),reason:form.reason};
        createQuantityLedger({...value,productName:product.name,perBase:sale.perBase},previewMeta(),ledgers());await submit('createPreorderLedger',[value]);
      }
      else if(action==='preorder-adjust-save'){const row=ledger(),changes={quantity:Number(form.quantity),reason:form.reason};adjustQuantityLedger(row,changes,expectedVersion,previewMeta());await submit('adjustPreorderLedger',[row.id,changes,expectedVersion]);}
      else if(action==='preorder-redeem-save'){
        const row=ledger(),selected=candidates(row).find(item=>item.key===form.selection);if(!selected||selected.message)throw new Error('请选择有效的订单商品行。');
        if(selected.amount>preorderBalance(row).remaining+1e-9)throw new Error('此订单的领用数量超过预购余额。');
        await submit('redeemPreorderLedger',[row.id,{orderId:selected.order.id,lineIndex:selected.index},expectedVersion]);
      }
    }catch(failure){error=translatedError(failure.message);if(active())render();}
    return true;
  }
  function handleInput(el){const field=el.dataset?.preorderField;if(!field)return false;if(ui.role!=='admin'||busy||pending)return true;if(['totalQty','quantity','reason'].includes(field))form[field]=el.value;return true;}
  function handleChange(el){const field=el.dataset?.preorderField;if(!field)return false;if(ui.role!=='admin'||busy||pending)return true;form[field]=el.value;if(field==='productId'){const product=products().find(row=>row.id===el.value),units=product?model.getSaleUnits(product.id):[];form.unit=units.length===1?units[0].unit:'';}if(['productId','unit','selection'].includes(field))render();return true;}
  return {handleAction,handleChange,handleInput};
}
