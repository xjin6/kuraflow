import {t,tx,ta,translatedError} from '../../i18n/index.js';
import {storeOrderEditPolicy} from '../../shared/store-order-policy.js';

export function storeOrderExpectedQuotes(model,order,changes) {
  return Object.fromEntries(Object.entries(changes.quantities).filter(([,qty])=>Number(qty)>0).flatMap(([id])=>{
    const unit=changes.units[id],old=order.items.find(line=>line.productId===id);
    if(old&&(old.unit||model.getProduct(id)?.unit)===unit)return [];
    const quote=model.getUnitQuote(order.storeId,id,unit);
    return [[id,{unit,price:quote.price,taxBasis:quote.taxBasis,taxRate:quote.taxRate,perBase:model.getUnitFactor(id,unit)}]];
  }));
}

export function createStoreOrderEditor(ctx) {
  const {model,ui,activeStore,escape:esc,money,button,modal,closeOverlay,render,toast}=ctx;
  const now=ctx.now||(()=>Date.now()),drafts=new Map();let current=null;
  const clone=value=>JSON.parse(JSON.stringify(value));
  const orderFor=id=>{const order=model.state.orders.find(row=>row.id===id);if(ui.role!=='client'||!order||order.storeId!==activeStore()?.id)throw new Error('无法查看该订单。');return order;};
  const key=id=>'kuraflow-order-edit:'+JSON.stringify([ctx.draftScope||'local',activeStore()?.id,id]);
  const saveDraft=draft=>{try{sessionStorage.setItem(key(draft.orderId),JSON.stringify({...draft,busy:false,error:''}));}catch{/* In-memory drafts stay available. */}};
  const forget=draft=>{drafts.delete(draft.orderId);try{sessionStorage.removeItem(key(draft.orderId));}catch{}};
  const assertEditable=order=>{const policy=storeOrderEditPolicy(order,now());if(!policy.editable)throw new Error(policy.reason||'当前订单不能修改或撤销。');};
  const activeDialog=draft=>document.getElementById('store-order-editor')?.dataset.orderId===draft.orderId;
  function cachedDraft(order) {
    let draft=drafts.get(order.id);if(draft)return draft;
    try {const saved=JSON.parse(sessionStorage.getItem(key(order.id))||'null');if(saved?.orderId===order.id&&saved.original?.storeId===order.storeId&&Array.isArray(saved.rows)&&saved.rows.length<=500)draft={...saved,busy:false,error:''};}catch{}
    if(draft)drafts.set(order.id,draft);return draft;
  }
  function actions(order) {
    if(ui.role!=='client'||order.storeId!==activeStore()?.id)return '';
    if(cachedDraft(order)?.uncertain)return `<div class="store-order-actions">${button(tx('核对上次操作'),'store-order-recover','secondary',`type="button" data-id="${esc(order.id)}"`)}</div>`;
    if(order.stage==='cancelled')return '';
    const policy=storeOrderEditPolicy(order,now());
    if(!policy.editable)return `<small class="store-order-policy">${esc(t(policy.reason||'当前订单不能修改或撤销。'))}</small>`;
    return `<div class="store-order-actions">${button(tx('修改订单'),'store-order-edit','secondary',`type="button" data-id="${esc(order.id)}"`)}${button(tx('撤销订单'),'store-order-cancel','ghost',`type="button" data-id="${esc(order.id)}"`)}</div>`;
  }
  function loadDraft(order) {
    let draft=cachedDraft(order);if(draft)return draft;
    draft||={orderId:order.id,original:clone(order),version:order.editVersion||0,rows:order.items.map(line=>({id:line.productId,unit:line.unit||model.getProduct(line.productId)?.unit||'',quantity:String(line.qty)})),note:order.note||'',stage:'edit',payload:null,error:'',busy:false};
    drafts.set(order.id,draft);return draft;
  }
  function availableUnits(draft,row) {
    let units=[];try{units=model.getQuotedSaleUnits(draft.original.storeId,row.id).map(item=>item.unit);}catch{}
    const old=draft.original.items.find(line=>line.productId===row.id);if(old?.unit&&!units.includes(old.unit))units.unshift(old.unit);
    return units;
  }
  function rowInfo(draft,row) {
    const old=draft.original.items.find(line=>line.productId===row.id),product=model.getProduct(row.id)||{};
    const retained=old&&(old.unit||product.unit)===row.unit;
    let quote=retained?old:null;try{quote||=model.getUnitQuote(draft.original.storeId,row.id,row.unit);}catch{}
    return {name:old?.productName||product.name||row.id,spec:old?.spec??product.spec??'',price:quote?.price??null,retained};
  }
  function fields(draft) {
    const choices=model.getOrderableProducts(draft.original.storeId).filter(product=>!draft.rows.some(row=>row.id===product.id));
    return `<fieldset class="store-order-fields" ${draft.busy?'disabled':''}><div class="store-order-edit-lines">${draft.rows.map(row=>{
      const info=rowInfo(draft,row),units=availableUnits(draft,row);
      return `<div class="store-order-edit-line" data-edit-product="${esc(row.id)}"><div class="store-order-edit-name"><strong>${esc(info.name)}</strong>${info.spec?`<small>${esc(info.spec)}</small>`:''}<small>${tx(info.retained?'原单价':'当前单价')}：${info.price===null?tx('待报价'):money(info.price)}</small>${draft.original.items.find(line=>line.productId===row.id)?.shortageExcluded?`<small>${tx('缺货，本次不配送')}</small>`:''}</div><div class="store-order-edit-values"><label><span>${tx('单位')}</span>${units.length>1?`<select class="input" data-store-order-unit="${esc(row.id)}" ${ta('aria-label','{0}的单位',[esc(info.name)])}>${units.map(unit=>`<option value="${esc(unit)}" ${row.unit===unit?'selected':''}>${tx(unit)}</option>`).join('')}</select>`:`<span class="store-order-unit">${tx(row.unit)}</span>`}</label><label><span>${tx('数量')}</span><input class="input" type="number" min="${row.unit==='KG'?'0.001':'1'}" step="${row.unit==='KG'?'0.001':'1'}" value="${esc(row.quantity)}" data-store-order-qty="${esc(row.id)}" ${ta('aria-label','{0}的数量',[esc(info.name)])} required></label><button type="button" class="text-button" data-action="store-order-remove" data-id="${esc(row.id)}">${tx('移除')}</button></div></div>`;
    }).join('')||`<p>${tx('请至少保留一种商品，整单取消请使用撤销订单。')}</p>`}</div><div class="store-order-add"><label><span>${tx('添加商品')}</span><select class="input" id="store-order-add-product" ${ta('aria-label','添加商品')} ${choices.length?'':'disabled'}><option value="">${tx('选择商品')}</option>${choices.map(product=>`<option value="${esc(product.id)}">${esc(product.name)}${product.spec?' · '+esc(product.spec):''}</option>`).join('')}</select></label>${button(tx('添加'),'store-order-add','secondary',`type="button" ${choices.length?'':'disabled'}`)}</div><label class="field"><span>${tx('配送备注')}</span><textarea class="input" id="store-order-edit-note" maxlength="500" rows="2">${esc(draft.note)}</textarea></label></fieldset>`;
  }
  function changesFor(draft) {
    if(!draft.rows.length)throw new Error('请至少保留一种商品，整单取消请使用撤销订单。');
    const quantities={},units={};
    for(const row of draft.rows){const qty=Number(row.quantity),precision=row.unit==='KG'?1000:1;if(!Number.isFinite(qty)||qty<=0||Math.abs(qty*precision-Math.round(qty*precision))>1e-7)throw new Error(row.unit==='KG'?'KG 数量最多保留三位小数。':'按完整订货单位填写整数数量。');quantities[row.id]=qty;units[row.id]=row.unit;}
    return {quantities,units,note:draft.note};
  }
  function review(draft) {
    return `<div class="store-order-review">${draft.rows.map(row=>{const info=rowInfo(draft,row),old=draft.original.items.find(line=>line.productId===row.id);return `<div><strong>${esc(info.name)}</strong><span>${old?esc(old.qty)+' '+tx(old.unit||row.unit):tx('新增')} → ${esc(row.quantity)} ${tx(row.unit)}</span><small>${info.price===null?tx('待报价'):money(info.price)+' / '+tx(row.unit)}</small>${old?.shortageExcluded?`<small>${tx(Number(row.quantity)!==Number(old.qty)||row.unit!==(old.unit||model.getProduct(row.id)?.unit)?'修改数量或单位后会恢复配送，并由厨房重新配货。':'缺货，本次不配送')}</small>`:''}</div>`;}).join('')}${draft.original.items.filter(line=>!draft.rows.some(row=>row.id===line.productId)).map(line=>`<div class="store-order-removed"><strong>${esc(line.productName||model.getProduct(line.productId)?.name||line.productId)}</strong><span>${tx('移除')}</span></div>`).join('')}<p>${tx('配送备注')}：${esc(draft.note||'—')}</p></div>`;
  }
  function show(draft) {
    current=draft;
    const edit=draft.stage==='edit',cancel=draft.stage==='cancel';
    const body=`<p class="store-order-editor-summary">${esc(draft.orderId)} · ${tx('配送日期')} ${esc(draft.original.deliveryDate)}</p><p class="store-order-cutoff-note">${tx('配送前可修改或撤销；修改商品后需重新核对配货。')}</p>${cancel?`<p>${tx('撤销后本单不再配送，商品和订单记录仍会保留。')}</p>`:edit?fields(draft):review(draft)}<p class="inline-editor-feedback" role="alert">${esc(translatedError(draft.error||''))}</p>`;
    const footer=edit?button(tx('关闭'),'close','secondary','type="button"')+`<button class="btn btn-primary" type="submit" ${draft.busy?'disabled':''}>${tx('核对修改')}</button>`:button(tx(draft.uncertain?'关闭':'返回'),'store-order-back','secondary','type="button"')+button(tx(draft.uncertain?'重试核对':cancel?'确认撤销':'确认修改'),'store-order-confirm',cancel?'danger':'primary',`type="button" ${draft.busy?'disabled':''}`);
    modal(tx(cancel?'撤销订单':edit?'修改订单':'确认修改'),body,footer,'store-order-editor');
    const form=document.getElementById('store-order-editor');form.dataset.orderId=draft.orderId;
    form.closest('.modal').classList.add('store-order-editor-modal');
  }
  function open(id,stage) {
    const order=orderFor(id),prior=loadDraft(order);
    if(prior.busy)return;
    if(!prior.uncertain){assertEditable(order);prior.stage=stage;prior.error='';prior.payload=null;prior.requestId=crypto.randomUUID();}
    show(prior);saveDraft(prior);
  }
  function handleInput(input) {
    if(!input.closest?.('#store-order-editor')||!current||current.busy||current.stage!=='edit')return false;
    if(input.id==='store-order-edit-note')current.note=input.value;
    else if(input.dataset.storeOrderQty){const row=current.rows.find(row=>row.id===input.dataset.storeOrderQty);if(row)row.quantity=input.value;}
    else return false;
    saveDraft(current);return true;
  }
  function handleChange(input) {
    if(handleInput(input))return true;
    if(!input.dataset.storeOrderUnit||!current||current.busy||current.stage!=='edit')return false;
    const row=current.rows.find(row=>row.id===input.dataset.storeOrderUnit);if(!row)return false;
    row.unit=input.value;row.quantity='1';saveDraft(current);show(current);return true;
  }
  async function handleSubmit(form) {
    if(form.id!=='store-order-editor')return false;
    const draft=current;if(!draft||draft.busy||draft.stage!=='edit')return true;
    try{assertEditable(orderFor(draft.orderId));const changes=changesFor(draft);draft.payload={changes,expectedQuotes:storeOrderExpectedQuotes(model,draft.original,changes)};draft.stage='review';draft.error='';saveDraft(draft);show(draft);}catch(error){draft.error=error.message;const target=form.querySelector('[role="alert"]');if(target)target.textContent=translatedError(error.message);}
    return true;
  }
  async function confirm(draft) {
    if(draft.busy)return;
    if(!draft.uncertain)assertEditable(orderFor(draft.orderId));
    // Persist uncertainty before issuing the request: the browser can close
    // after the server commits but before any success/error callback runs.
    draft.busy=true;draft.uncertain=true;draft.error='';saveDraft(draft);show(draft);
    try {
      if(draft.stage==='cancel')await model.cancelStoreOrder(draft.orderId,draft.version,draft.requestId);
      else await model.updateStoreOrder(draft.orderId,clone(draft.payload.changes),draft.version,clone(draft.payload.expectedQuotes),draft.requestId);
      forget(draft);if(activeDialog(draft))closeOverlay();render();toast(t(draft.stage==='cancel'?'订单已撤销。':'订单修改已保存。'));
    }catch(error){draft.uncertain=!error.status||error.status>=500;draft.error=draft.uncertain?t('保存结果尚未确认，请重试核对；不会重复操作。'):translatedError(error.message)+(draft.stage==='review'?' '+t('草稿已保留。'):'');saveDraft(draft);if(activeDialog(draft))show(draft);}
    finally{draft.busy=false;if(activeDialog(draft))show(draft);}
  }
  async function handleAction(action,el) {
    if(!action.startsWith('store-order-'))return false;
    if(ui.role!=='client')throw new Error('当前账号无法访问此页面。');
    if(action==='store-order-recover'){const draft=cachedDraft(orderFor(el.dataset.id));if(draft?.uncertain&&!draft.busy)show(draft);return true;}
    if(action==='store-order-edit'||action==='store-order-cancel'){open(el.dataset.id,action==='store-order-edit'?'edit':'cancel');return true;}
    const draft=current;if(!draft||draft.busy||!activeDialog(draft))return true;
    if(action==='store-order-confirm'){await confirm(draft);return true;}
    if(action==='store-order-back'){
      if(draft.uncertain){closeOverlay();return true;}
      const latest=orderFor(draft.orderId);assertEditable(latest);draft.original=clone(latest);draft.version=latest.editVersion||0;draft.stage='edit';draft.error='';draft.payload=null;draft.requestId=crypto.randomUUID();show(draft);saveDraft(draft);return true;
    }
    if(draft.stage!=='edit')return true;
    if(action==='store-order-remove')draft.rows=draft.rows.filter(row=>row.id!==el.dataset.id);
    if(action==='store-order-add'){
      const id=document.getElementById('store-order-add-product')?.value;if(!id||draft.rows.some(row=>row.id===id))return true;
      const units=model.getQuotedSaleUnits(draft.original.storeId,id);if(!units.length)return true;draft.rows.push({id,unit:units[0].unit,quantity:'1'});
    }
    draft.error='';saveDraft(draft);show(draft);return true;
  }
  return {actions,handleAction,handleInput,handleChange,handleSubmit};
}
