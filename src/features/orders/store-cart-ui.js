import {t,tx,ta,mp,setI18nText} from '../../i18n/index.js';
import {earliestStoreDeliveryDate} from '../../shared/store-order-policy.js';
import {orderSettlement} from '../../shared/settlement-data.js';
import {CURRENT_DOCUMENT_ROUNDING_POLICY} from '../../shared/document-templates.js';
import {decimalProduct} from '../../shared/decimal-money.js';

/** One persistent cart form shared by the desktop aside and mobile sheet. */
export function createStoreCartUI(ctx){
  const {app,model,ui,escape:esc,money,icon,button,activeStore,cartItems,cartTotal,qtyControl}=ctx;
  const small=()=>window.matchMedia('(max-width:720px)').matches;
  const eligible=()=>ui.role==='client'&&ui.page==='products';
  const date=()=>model.state.cartDeliveryDate||earliestStoreDeliveryDate();
  let previousFocus=null,bodyOverflow=null,focusFrame=0,focusGeneration=0;
  const inertNodes=new Map();
  function heading(){return `<button type="button" class="ordering-date-action text-button" data-action="cart-date" ${ta('aria-label','选择配送日期')}>${icon('calendar')}<span data-ordering-date>${tx('配送 {0}',[date().slice(5).replace('-','/')])}</span>${icon('chevron')}</button>`;}
  function bar(){const n=cartItems().length;return `<div class="mobile-cart-bar ordering-cart-bar"><button type="button" class="ordering-cart-summary" data-action="cart-scroll" ${ta('aria-label','查看订货单')}><span class="ordering-cart-symbol">${icon('bag')}<b data-cart-count ${n?'':'hidden'}>${n}</b></span><span class="ordering-cart-labels"><strong data-cart-total>${money(cartTotal())}</strong><span data-cart-caption>${n?tx('已选 {0} 项 · 商品小计',[n]):tx('尚未选择商品')}</span></span></button>${button(tx('去核对'),'cart-scroll','primary',n?'':'disabled')}</div>`;}
  function line(i){return `<div class="cart-line" data-cart-line="${esc(i.product.id)}">${i.product.image?`<button type="button" class="cart-product-visual product-image-button" data-action="price-info" data-id="${esc(i.product.id)}" aria-haspopup="dialog" ${ta('aria-label','查看{0}的商品详情',[esc(i.product.name)])}><img src="${esc(i.product.image)}" alt="" loading="lazy"></button>`:`<span class="cart-product-visual cart-product-placeholder" aria-hidden="true">${icon('box')}</span>`}<div class="cart-line-details"><strong>${esc(i.product.name)}</strong><div class="cart-line-meta"><span class="cart-line-quote">${(i.price===null?t('待报价'):money(i.price))} / ${tx(i.unit)}</span><strong class="cart-line-amount">${i.price===null?tx('待报价'):money(decimalProduct([i.qty,i.price]))}</strong></div></div><div class="cart-line-actions">${qtyControl(i.product.id,i.qty,i.recovering?null:model.getUnitOrderableStock(activeStore().id,i.product.id,i.unit),i.unit)}<button type="button" class="icon-button" data-action="remove-cart" data-id="${esc(i.product.id)}" ${ta('aria-label','移除{0}',[esc(i.product.name)])}>${icon('close')}</button></div></div>`;}
  function summary(){
    const record=orderSettlement(model,{id:'cart-preview',documentRoundingPolicy:CURRENT_DOCUMENT_ROUNDING_POLICY,storeId:activeStore().id,stage:'pending',items:cartItems().map(i=>({...(model.getCartQuote||model.getUnitQuote).call(model,activeStore().id,i.product.id,i.unit),productId:i.product.id,qty:i.qty,unit:i.unit}))});
    return `<div class="cart-total"><span>${tx('商品小计')}</span><strong>${money(record.amount)}</strong></div>${record.taxGroups.map(g=>`<div class="cart-tax"><span>${tx('消费税（{0}%）',[Number((g.rate*100).toFixed(6))])}</span><strong>${money(g.tax)}</strong></div>`).join('')}<div class="cart-tax cart-gross"><span>${tx('含税商品金额')}</span><strong>${record.gross===null?tx('待确认'):money(record.gross)}</strong></div>${record.taxUnknown?`<p class="cart-tax-note">${tx('部分商品税率待确认')}</p>`:''}`;
  }
  function panel(){const items=cartItems();return `<div class="cart-sheet-backdrop" data-action="cart-close" hidden></div><aside class="cart-panel section-card" aria-labelledby="cart-title"><div class="section-header cart-header"><h2 id="cart-title" class="section-title">${tx('我的订货单')}<span class="counter">${items.length}</span></h2><div class="cart-header-actions"><button type="button" class="text-button" data-action="clear-cart" ${items.length?'':'hidden'}>${tx('清空')}</button><button type="button" class="icon-button cart-sheet-close" data-action="cart-close" ${ta('aria-label','关闭订货单')}>${icon('close')}</button></div></div><div class="cart-body"><div class="cart-lines" ${items.length?'':'hidden'}>${items.map(line).join('')}</div><div class="cart-empty" ${items.length?'hidden':''}>${icon('box')}<strong>${tx('尚未选择商品')}</strong><p>${tx('点击商品旁的 + 开始订货')}</p></div><div class="cart-fulfillment"><div class="field"><label for="delivery-date">${tx('期望配送日期')}</label><input class="input" type="date" id="delivery-date" required min="${earliestStoreDeliveryDate()}" value="${esc(date())}"><small class="store-order-cutoff-note">${tx('配送日当天东京时间 04:00 截单。')}</small></div><div class="field"><label class="cart-field-label" for="order-note"><span>${tx('配送备注')}</span><small>${tx('选填')}</small></label><textarea class="input" id="order-note" rows="2" ${ta('placeholder','例如：请在午市前送达')}>${esc(model.state.cartNote||'')}</textarea></div></div><div class="cart-summary">${summary()}</div><p class="store-order-cutoff-note" data-order-submit-status role="status" hidden></p>${button(tx('提交订货单'),'submit-order','primary cart-submit',items.length?'':'disabled','arrow')}</div></aside>`;}
  function restoreInert(){for(const [node,value]of inertNodes){if(value===null)node.removeAttribute('inert');else node.setAttribute('inert',value);}inertNodes.clear();}
  function sync(){
    const panel=app.querySelector('.cart-panel'),backdrop=app.querySelector('.cart-sheet-backdrop'),bar=app.querySelector('.mobile-cart-bar');
    if(!eligible()||!small())ui.mobileCartOpen=false;
    const open=Boolean(ui.mobileCartOpen&&panel),overlay=Boolean(ctx.hasOverlay?.());
    restoreInert();
    panel?.classList.toggle('is-mobile-open',open);
    if(panel){panel.inert=Boolean(small()&&!open||open&&overlay);if(open){panel.setAttribute('role','dialog');panel.setAttribute('aria-modal',String(!overlay));}else{panel.removeAttribute('role');panel.removeAttribute('aria-modal');}}
    if(backdrop)backdrop.hidden=!open;if(bar)bar.hidden=open;
    if(open){
      if(bodyOverflow===null)bodyOverflow=document.body.style.overflow;document.body.style.overflow='hidden';
      app.querySelectorAll('.sidebar,.topbar,.page-heading,.client-banner,.client-product-list,.mobile-cart-bar,.page-footer').forEach(node=>{inertNodes.set(node,node.getAttribute('inert'));node.setAttribute('inert','');});
    }else if(bodyOverflow!==null){if(!overlay)document.body.style.overflow=bodyOverflow;bodyOverflow=null;}
  }
  function open(focusDate=false){
    const panel=app.querySelector('.cart-panel');if(!panel)return;
    if(small()){previousFocus=document.activeElement;ui.mobileCartOpen=true;sync();}
    else panel.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'start'});
    const request=++focusGeneration;cancelAnimationFrame(focusFrame);focusFrame=requestAnimationFrame(()=>{
      focusFrame=0;
      const focus=()=>{if(request!==focusGeneration||!panel.isConnected||!eligible()||small()&&!ui.mobileCartOpen)return;if(focusDate){const trigger=panel.querySelector('.ui-date-trigger');if(trigger){trigger.focus({preventScroll:true});trigger.click();}else panel.querySelector('#delivery-date')?.focus({preventScroll:true});}else if(small()&&!panel.contains(document.activeElement))panel.querySelector('.cart-sheet-close')?.focus({preventScroll:true});};
      // Fixed pickers use viewport coordinates. Open them after the sheet has
      // settled back to transform:none; canceled/obsolete requests stay inert.
      const moving=focusDate&&small()?(panel.getAnimations?.()||[]).filter(animation=>animation.playState!=='finished'):[];
      if(moving.length)Promise.allSettled(moving.map(animation=>animation.finished)).then(focus);else focus();
    });
  }
  function close(){focusGeneration++;cancelAnimationFrame(focusFrame);focusFrame=0;ui.mobileCartOpen=false;sync();if(previousFocus?.isConnected)previousFocus.focus({preventScroll:true});previousFocus=null;}
  function refresh(){
    const items=cartItems(),panel=app.querySelector('.cart-panel');
    for(const input of app.querySelectorAll('[data-cart-input]')){
      const id=input.dataset.cartInput,item=items.find(row=>row.product.id===id),inCart=Boolean(input.closest('[data-cart-line]'));
      const unit=inCart&&item?item.unit:model.getCartUnit(id),q=inCart&&item?item.qty:item?.recovering&&item.unit!==unit?0:model.state.cart[id]||0;
      const stock=inCart&&item?.recovering?null:model.getUnitOrderableStock(activeStore().id,id,unit);
      if(input!==document.activeElement)input.value=q;
      const control=input.closest('.qty-control');if(control){control.querySelector('[data-action="cart-minus"]').disabled=q<=0;control.querySelector('[data-action="cart-plus"]').disabled=stock!==null&&q>=stock;}
    }
    if(panel){const lines=panel.querySelector('.cart-lines'),ids=new Set(items.map(i=>i.product.id));
      lines.querySelectorAll('[data-cart-line]').forEach(row=>{if(!ids.has(row.dataset.cartLine)){const focused=row.contains(document.activeElement);row.remove();if(focused)panel.querySelector('.cart-sheet-close')?.focus({preventScroll:true});}});
      for(const i of items){const row=[...lines.querySelectorAll('[data-cart-line]')].find(n=>n.dataset.cartLine===i.product.id);if(!row)lines.insertAdjacentHTML('beforeend',line(i));else{setI18nText(row.querySelector('.cart-line-quote'),()=>money(i.price)+' / '+t(i.unit));row.querySelector('.cart-line-amount').textContent=i.price===null?t('待报价'):money(decimalProduct([i.price,i.qty]));}}
      lines.hidden=!items.length;panel.querySelector('.cart-empty').hidden=Boolean(items.length);panel.querySelector('.counter').textContent=items.length;panel.querySelector('[data-action="clear-cart"]').hidden=!items.length;panel.querySelector('.cart-summary').innerHTML=summary();panel.querySelector('[data-action="submit-order"]').disabled=!items.length;
    }
    const bar=app.querySelector('.mobile-cart-bar');if(bar){const count=bar.querySelector('[data-cart-count]');count.textContent=items.length;count.hidden=!items.length;bar.querySelector('[data-cart-total]').textContent=money(cartTotal());setI18nText(bar.querySelector('[data-cart-caption]'),()=>items.length?t('已选 {0} 项 · 商品小计',[items.length]):t('尚未选择商品'));bar.querySelector('.btn').disabled=!items.length;}
    app.querySelectorAll('[data-ordering-date]').forEach(node=>setI18nText(node,()=>t('配送 {0}',[date().slice(5).replace('-','/')])));
    ctx.syncSubmission?.();sync();
  }
  function handleKeydown(event){
    if(!ui.mobileCartOpen||ctx.hasOverlay?.()||event.defaultPrevented)return false;
    if(event.key==='Escape'){event.preventDefault();close();return true;}
    if(event.key==='Tab'){const nodes=[...app.querySelectorAll('.cart-panel button:not(:disabled),.cart-panel input:not(:disabled):not([type="hidden"]),.cart-panel textarea:not(:disabled)')].filter(n=>n.getClientRects().length&&!n.closest('[hidden]')&&!n.classList.contains('ui-select-native')),first=nodes[0],last=nodes.at(-1);if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}}
    return false;
  }
  return {panel,bar,heading,open,close,sync,refresh,handleKeydown};
}
