import {matchesSearch} from '../../shared/search-text.js';
import {mp, mj, me, t, tx, ta, setI18nText} from "../../i18n/index.js";
export function createPricingUI(ctx){
  const {model,ui,escape:esc,icon,button,money,modal,closeOverlay,render,toast,managementHeading}=ctx;
  const selected=()=>model.getQuotePlan(ui.quotePlanId)||model.getQuotePlans()[0]||null;
  const field=(label,name,value,extra='')=>`<div class="field"><label for="pricing-${name}">${tx(label)}</label><input class="input" id="pricing-${name}" name="${name}" value="${esc(value??'')}" ${extra}></div>`;
  const footer=text=>button(tx("取消"),'close','secondary','type="button"')+`<button type="submit" class="btn btn-primary">${tx(text)}</button>`;
  function picker(store){return `<button type="button" class="text-button quote-plan-picker" data-action="assign-store-plan" data-id="${esc(store.id)}" ${ta("aria-label", "选择{0}的报价方案", [esc(store.name)])}>${esc((model.getStoreQuotePlan(store.id)?.name || t("独立报价")))}${icon('chevron')}</button>`;}
  function selector(store){return `<select class="select quote-select" id="store-quote-plan" ${ta("aria-label", "报价方案")} data-store="${esc(store.id)}" data-version="${store.quoteAssignmentVersion||0}"><option value="">${tx("独立报价")}</option>${model.getQuotePlans().map(plan=>`<option value="${esc(plan.id)}" ${store.quotePlanId===plan.id?'selected':''}>${esc(plan.name)}</option>`).join('')}</select>`;}
  async function handleChange(input){
    if(input.id!=='store-quote-plan')return false;
    if(ui.role!=='admin')throw new Error('仅管理员可选择报价方案。');
    const storeId=input.dataset.store,planId=input.value||null;input.disabled=true;
    try{await model.setStoreQuotePlan(storeId,planId,Number(input.dataset.version));render();toast('报价方案已更新。');}
    catch(error){render();toast(error.message||'保存失败，请重试。');}
    finally{input.disabled=false;}
    return true;
  }
  let pending=false;
  const expandedUnavailable=new Set();
  const onBoard=planId=>document.querySelector('.pricing-board')?.dataset.pricingPlan===planId;
  function refreshBoard(planId){
    if(!onBoard(planId))return;
    const positions=[...document.querySelectorAll('.pricing-group-list')].map(el=>[el.dataset.pricingList,el.scrollTop]);
    render();for(const [id,top]of positions){const el=document.querySelector(`[data-pricing-list="${id}"]`);if(el)el.scrollTop=top;}
  }
  async function moveProduct(productId,planId,available,version){
    if(pending||ui.role!=='admin')return;
    const plan=model.getQuotePlan(planId);if(!plan)return;
    if(model.isQuotePlanProductAvailable(planId,productId)===available)return;
    pending=true;refreshBoard(planId);
    try{
      await model.setQuotePlanProductAvailability(planId,productId,available,version);
      toast(available?'已移至可报价商品。':'已移至不可用商品。');
    }catch(error){
      if(error.status===409)try{await model.refresh?.();}catch{}
      toast(error.message||'保存失败，请重试。');
    }finally{
      pending=false;refreshBoard(planId);
      if(onBoard(planId)&&!document.querySelector('[role="dialog"]')&&!document.activeElement?.matches('input,textarea,select')){
        const row=[...document.querySelectorAll('[data-pricing-product]')].find(el=>el.dataset.pricingProduct===productId);const focus=row&&!row.closest('[hidden]')?row.querySelector('[data-action="move-plan-product"]'):document.querySelector('[data-action="toggle-unavailable-products"]');focus?.focus({preventScroll:true});
      }
    }
  }
  function productCard(p,plan,available){
    const units=model.getSaleUnits(p.id).map(({unit})=>({unit,q:plan?model.getQuotePlanPrice(plan.id,p.id,unit):{price:null}}));
    const move=`<button type="button" class="pricing-move-button" data-action="move-plan-product" data-id="${esc(p.id)}" data-plan="${esc(plan?.id||'')}" data-available="${!available}" data-version="${plan?.version||0}" ${!plan||pending?'disabled':''} ${ta('aria-label',available?'将{0}移至不可用商品':'将{0}移至可报价商品',[esc(p.name)])}>${tx(available?'停用':'启用')}</button>`;
    return `<tr class="${available?'':'pricing-product-unavailable'}" data-pricing-product="${esc(p.id)}" data-pricing-plan="${esc(plan?.id||'')}" data-version="${plan?.version||0}" data-available="${available}"><td><div class="product-table-cell">${p.image?`<img class="pricing-product-photo" src="${esc(p.image)}" alt="" loading="lazy" draggable="false">`:`<span class="pricing-product-photo pricing-product-placeholder">${icon('box')}</span>`}<div><button type="button" class="product-name-link" data-action="product-detail" data-id="${esc(p.id)}">${esc(p.name)}</button><span class="cell-secondary">${esc(p.spec)}</span></div></div></td><td colspan="2"><div class="pricing-unit-list">${units.map(({unit,q},index)=>`<div class="pricing-unit-row"><span>${tx(unit)}</span><div class="pricing-quote-actions">${available?`<button type="button" class="pricing-price" data-action="edit-plan-price" data-plan="${esc(plan.id)}" data-id="${esc(p.id)}" data-unit="${esc(unit)}" ${pending?'disabled':''} ${ta('aria-label','设置{0}每{1}的方案单价',[esc(p.name),esc(unit)])}><strong>${q.price===null?tx('待报价'):money(q.price)}</strong><small>${q.price===null?'':tx(q.taxBasis==='inclusive'?'含税':q.taxBasis==='exclusive'?'未税':'税口径未设置')}</small>${q.derivedFrom?`<small>${tx('按{0}换算',[mp(q.derivedFrom.unit)])}</small>`:''}${icon('edit')}</button>`:`<span class="pricing-unavailable-caption"><strong>${tx('不可用')}</strong></span>`}${index===0?move:'<span class="pricing-move-placeholder" aria-hidden="true"></span>'}</div></div>`).join('')}</div></td></tr>`;
  }
  function page(){
    if(ui.role!=='admin')throw new Error('仅管理员可管理报价。');
    const plans=model.getQuotePlans(),plan=selected(),products=model.getProducts(),query=(ui.query||'').toLowerCase();
    const members=plan?model.getStores().filter(s=>s.quotePlanId===plan.id):[];
    const groups=[{id:'available',available:true,label:'可报价商品'},{id:'unavailable',available:false,label:'不可用商品'}].map(group=>{
      const all=products.filter(p=>Boolean(plan&&model.isQuotePlanProductAvailable(plan.id,p.id))===group.available);
      return {...group,all,list:all.filter(p=>matchesSearch(query,p.name,p.spec,p.sku))};
    });
    return managementHeading('products','pricing',button(tx('新建报价方案'),'new-quote-plan','primary','','plus'))+`<section class="section-card pricing-workspace"><div class="pricing-toolbar"><div class="tabs pricing-plan-tabs" role="tablist" ${ta('aria-label','报价方案')}>${plans.map(p=>`<button type="button" class="tab ${plan?.id===p.id?'active':''}" role="tab" aria-selected="${plan?.id===p.id}" data-action="select-quote-plan" data-id="${esc(p.id)}">${esc(p.name)}<span>${tx('{0} 店',[model.getStores().filter(s=>s.quotePlanId===p.id).length])}</span></button>`).join('')||`<strong>${tx('暂无报价方案')}</strong>`}</div><div class="pricing-plan-actions">${model.getQuotePlans(true).some(p=>p.deletedAt)?button(tx('已删除报价'),'deleted-quote-plans','ghost'):''}${plan?`<button type="button" class="icon-button" data-action="rename-quote-plan" data-id="${esc(plan.id)}" ${ta('aria-label','修改方案名称')}>${icon('edit')}</button>${button(tx('关联门店 · {0}',[members.length]),'quote-plan-members','secondary',`data-id="${esc(plan.id)}"`,'store')}`:`<span>${tx('先创建一个报价方案')}</span>`}</div></div>
      <div class="pricing-products-toolbar"><span>${tx('{0} 个商品',[products.length])}</span><label class="search-box catalogue-search">${icon('search')}<input id="catalogue-search" ${ta('aria-label','搜索商品')} ${ta('placeholder','搜索商品、规格')} value="${esc(ui.query)}"></label></div>
      <div class="pricing-board" data-pricing-plan="${esc(plan?.id||'')}" aria-busy="${pending}">${groups.map(group=>{const collapsed=!group.available&&!expandedUnavailable.has(plan?.id);return `<section class="pricing-group pricing-group-${group.id} ${collapsed?'is-collapsed':''}" data-pricing-group="${group.id}" role="region" ${ta("aria-label",group.label)}>${group.available?'':`<header class="pricing-group-header"><h2 id="pricing-group-${group.id}"><button type="button" class="pricing-collapse-button" data-action="toggle-unavailable-products" data-plan="${esc(plan?.id||'')}" aria-expanded="${!collapsed}" aria-controls="pricing-unavailable-list"><span>${tx(group.label)}</span><span class="pricing-collapse-meta">${group.all.length}${icon('chevron')}</span></button></h2></header>`}<div class="pricing-group-list" data-pricing-list="${group.id}" ${group.available?'':`id="pricing-unavailable-list" ${collapsed?'hidden':''}`}><div class="table-scroll"><table class="pricing-table catalog-table"><thead><tr><th>${tx('商品 / 规格')}</th><th>${tx('单位')}</th><th>${tx('销售单价 / 税口径')}</th></tr></thead><tbody>${group.list.map(p=>productCard(p,plan,group.available)).join('')||`<tr><td colspan="3" class="empty-state">${tx(query?'没有匹配的商品':'暂无商品')}</td></tr>`}</tbody></table></div></div></section>`;}).join('')}</div></section>`;
  }
  function planForm(id=''){
    const plan=id?model.getQuotePlan(id):null;
    modal((id ? tx("修改方案名称") : tx("新建报价方案")),field(tx("方案名称"),'name',plan?.name||'','required maxlength="40" placeholder="例如：标准报价、合作报价、团购报价"')+'<div class="inline-editor-feedback" role="alert"></div>',(id?button(tx('删除报价'),'delete-quote-plan','secondary',`type="button" data-id="${esc(id)}" data-version="${plan.version}"`):'')+footer('保存'),'pricing-plan-form');
    const form=document.getElementById('pricing-plan-form');form.dataset.id=id;form.dataset.version=plan?.version||0;
  }
  function deleteForm(id,version){
    const plan=model.getQuotePlan(id);if(!plan)throw new Error('报价方案不存在。');
    const members=model.getStores().filter(store=>!store.deletedAt&&store.quotePlanId===id);
    modal(tx('删除报价'),`<p>${tx('确认删除「{0}」？',[esc(plan.name)])}</p><p class="form-hint">${tx('删除后可从已删除报价恢复，历史订单不变。')}</p>${members.length?`<p role="alert">${tx('仍有 {0} 家门店使用此报价，请先更换它们的报价方案。',[members.length])}</p>`:''}<div class="inline-editor-feedback" role="alert"></div>`,button(tx('取消'),'close','secondary')+(members.length?button(tx('管理关联门店'),'quote-plan-members','secondary',`data-id="${esc(id)}"`):'')+button(tx('确认删除'),'confirm-delete-quote-plan','primary',`data-id="${esc(id)}" data-version="${version}" ${members.length?'disabled':''}`),'pricing-delete-form');
  }
  function deletedPlans(){
    const plans=model.getQuotePlans(true).filter(plan=>plan.deletedAt);
    modal(tx('已删除报价'),`<div class="pricing-deleted-plans">${plans.map(plan=>`<div><span>${esc(plan.name)}</span>${button(tx('恢复报价方案'),'restore-quote-plan','secondary',`data-id="${esc(plan.id)}" data-version="${plan.version}"`)}</div>`).join('')||`<p>${tx('暂无已删除报价')}</p>`}</div><div class="inline-editor-feedback" role="alert"></div>`,button(tx('关闭'),'close','secondary'),'pricing-deleted-form');
  }
  function storeForm(id){const store=model.getStore(id);if(!store||store.deletedAt)throw new Error('门店不存在。');
    modal(tx("选择报价方案"),`<p class="pricing-form-title">${esc(store.name)}</p><div class="field"><label for="pricing-store-plan">${tx("报价方案")}</label><select class="input" id="pricing-store-plan" name="planId"><option value="">${tx("独立报价")}</option>${model.getQuotePlans().map(p=>`<option value="${esc(p.id)}" ${store.quotePlanId===p.id?'selected':''}>${esc(p.name)}</option>`).join('')}</select></div><p class="form-hint">${tx("选用方案后，新订单跟随方案价格；原独立报价保留，切回后恢复使用。")}</p><div class="inline-editor-feedback" role="alert"></div>`,footer('保存选择'),'pricing-store-form');
    const form=document.getElementById('pricing-store-form');form.dataset.id=id;form.dataset.version=store.quoteAssignmentVersion||0;
  }
  function priceForm(el){const p=model.getProduct(el.dataset.id),plan=model.getQuotePlan(el.dataset.plan),unit=el.dataset.unit,q=model.getQuotePlanPrice(plan.id,p.id,unit),count=model.getStores().filter(s=>s.quotePlanId===plan.id).length;
    modal(tx("设置方案单价"),`<p class="pricing-form-title">${esc(plan.name)} · ${esc(p.name)} / ${esc(unit)}</p>${field(tx("销售单价（日元）"),'price',q.derivedFrom ? '' : q.price,'type="number" min="0.01" step="0.01"')}<div class="form-grid"><div class="field"><label for="pricing-tax">${tx("税口径")}</label><select class="input" name="taxBasis" id="pricing-tax">${[['unspecified','未设置'],['inclusive','含税'],['exclusive','未税']].map(([v,n])=>`<option value="${v}" ${q.taxBasis===v?'selected':''}>${tx(n)}</option>`).join('')}</select></div>${field(tx("税率（%，选填）"),'taxRate',q.taxRate==null?'':q.taxRate*100,'type="number" min="0" max="100" step="any"')}</div><p class="form-hint">${tx("留空时按其他已报价单位换算；无可用价格时保持未报价。")}</p><p class="form-hint">${tx("保存后用于 {0} 家关联门店的新订单。", [count])}</p><div class="inline-editor-feedback" role="alert"></div>`,footer('保存单价'),'pricing-price-form');
    const form=document.getElementById('pricing-price-form');Object.assign(form.dataset,{id:p.id,plan:plan.id,unit,version:plan.version});
  }
  function membersForm(id){const plan=model.getQuotePlan(id),stores=model.getStores();
    modal(tx("关联门店"),`<p class="pricing-form-title">${esc(plan.name)}</p><div class="pricing-store-list">${(stores.map(store=>`<label><input type="checkbox" name="stores" value="${esc(store.id)}" ${store.quotePlanId===id?'checked':''}><span><strong>${esc(store.name)}</strong><small>${tx("当前：{0}", [me((model.getStoreQuotePlan(store.id)?.name || mp("独立报价")))])}</small></span></label>`).join('') || `<p>${tx("暂无门店")}</p>`)}</div><p class="form-hint">${tx("选中门店改用此方案；取消已关联门店会切回独立报价，历史订单不变。")}</p><div class="inline-editor-feedback" role="alert"></div>`,footer('保存关联'),'pricing-members-form');
    const form=document.getElementById('pricing-members-form');form.dataset.id=id;form.dataset.version=plan.version;form.dataset.versions=JSON.stringify(Object.fromEntries(stores.map(s=>[s.id,s.quoteAssignmentVersion||0])));
  }
  function costForm(id){const p=model.getProduct(id),cost=ctx.costFor?.(p)||{price:p.costPrice};modal(tx("设置成本价"),`<p class="pricing-form-title">${esc(p.name)} · ${esc(p.spec)}</p>${field('成本价（日元 / '+esc(p.unit)+'）','costPrice',cost.price,'type="number" min="0" step="any" placeholder="留空表示未设置"')}<div class="inline-editor-feedback" role="alert"></div>`,footer('保存成本价'),'pricing-cost-form');const form=document.getElementById('pricing-cost-form');form.dataset.id=id;form.dataset.version=p.costVersion||0;}
  async function handleAction(action,el){if(['delete-quote-plan','confirm-delete-quote-plan','deleted-quote-plans','restore-quote-plan'].includes(action)){
    if(ui.role!=='admin')throw new Error('仅管理员可管理报价。');if(pending)return true;
    if(action==='delete-quote-plan'){deleteForm(el.dataset.id,Number(el.dataset.version));return true;}
    if(action==='deleted-quote-plans'){deletedPlans();return true;}
    const form=el.closest('form');pending=true;el.disabled=true;
    try{
      if(action==='confirm-delete-quote-plan'){await model.deleteQuotePlan(el.dataset.id,Number(el.dataset.version));if(ui.quotePlanId===el.dataset.id)ui.quotePlanId=model.getQuotePlans()[0]?.id||'';}
      else {await model.restoreQuotePlan(el.dataset.id,Number(el.dataset.version));ui.quotePlanId=el.dataset.id;}
      if(form?.isConnected)closeOverlay();pending=false;render();toast(action==='confirm-delete-quote-plan'?'报价方案已删除。':'报价方案已恢复。');
    }catch(error){if(form?.isConnected)setI18nText(form.querySelector('.inline-editor-feedback'),()=>error.message||t('保存失败，请重试。'),'textContent');}
    finally{pending=false;if(el.isConnected)el.disabled=false;}return true;
  }
if(!['toggle-unavailable-products','move-plan-product','new-quote-plan','rename-quote-plan','select-quote-plan','quote-plan-members','edit-plan-price','assign-store-plan','product-cost','open-quote-plan'].includes(action))return false;if(ui.role!=='admin')throw new Error('仅管理员可管理报价与成本。');
    if(action==='toggle-unavailable-products'){const id=el.dataset.plan;if(selected()?.id!==id)return true;if(expandedUnavailable.has(id))expandedUnavailable.delete(id);else expandedUnavailable.add(id);refreshBoard(id);document.querySelector('[data-action="toggle-unavailable-products"]')?.focus({preventScroll:true});return true;}
    if(action==='move-plan-product'){await moveProduct(el.dataset.id,el.dataset.plan,el.dataset.available==='true',Number(el.dataset.version));return true;}
    if(action==='new-quote-plan')planForm();else if(action==='rename-quote-plan')planForm(el.dataset.id);else if(action==='quote-plan-members')membersForm(el.dataset.id);else if(action==='edit-plan-price')priceForm(el);else if(action==='assign-store-plan')storeForm(el.dataset.id);else if(action==='product-cost')costForm(el.dataset.id);else{ui.quotePlanId=el.dataset.id;if(action==='open-quote-plan')ctx.nav('catalogue','pricing');else render();history.replaceState(null,'','?'+new URLSearchParams({page:'catalogue',tab:'pricing',plan:ui.quotePlanId}));}return true;
  }
  async function handleSubmit(form){if(!form.id.startsWith('pricing-'))return false;if(ui.role!=='admin')throw new Error('仅管理员可管理报价。');const values=Object.fromEntries(new FormData(form)),id=form.dataset.id,version=Number(form.dataset.version),error=form.querySelector('[role=alert]');
    try{if(form.id==='pricing-plan-form'){if(id)await model.renameQuotePlan(id,values.name,version);else{const plan=await model.createQuotePlan(values.name);ui.quotePlanId=plan.id;}}
      else if(form.id==='pricing-cost-form')await model.setProductCost(id,values.costPrice===''?null:Number(values.costPrice),version);
      else if(form.id==='pricing-price-form')await model.setQuotePlanPrice(form.dataset.plan,id,form.dataset.unit,{price:values.price===''?null:Number(values.price),taxBasis:values.taxBasis,taxRate:values.taxBasis==='unspecified'||values.taxRate===''?null:Number(values.taxRate)/100},version);
      else if(form.id==='pricing-store-form')await model.setStoreQuotePlan(id,values.planId||null,version);
      else if(form.id==='pricing-members-form')await model.setQuotePlanMembers(id,new FormData(form).getAll('stores'),version,JSON.parse(form.dataset.versions));
      closeOverlay();render();if(form.id==='pricing-plan-form'&&!id)document.querySelector('.pricing-plan-tabs .active')?.scrollIntoView?.({block:'nearest',inline:'nearest'});toast('已保存。');
    }catch(failure){setI18nText(error, () => (failure.message || t("保存失败，请重试。")), "textContent");}return true;
  }
  return {page,picker,selector,handleChange,handleAction,handleSubmit};
}
