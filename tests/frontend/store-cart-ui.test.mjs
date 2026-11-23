import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {JSDOM,VirtualConsole} from 'jsdom';

const bundle=(await build({entryPoints:['src/features/orders/store-cart-ui.js'],bundle:true,write:false,format:'iife',globalName:'StoreCart',logLevel:'silent'})).outputFiles[0].text;

function fixture(t,{mobile=true,cart={p1:2},overlay=false}={}){
 const errors=[],vc=new VirtualConsole();vc.on('jsdomError',e=>errors.push(e));
 const dom=new JSDOM('<div id="app"></div>',{url:'https://store-cart.example.test',runScripts:'outside-only',pretendToBeVisual:true,virtualConsole:vc});
 const w=dom.window,d=w.document,app=d.getElementById('app'),frames=new Map(),scrolls=[];let serial=0,syncCalls=0;
 w.matchMedia=query=>({matches:query==='(max-width:720px)'?mobile:false});w.requestAnimationFrame=cb=>{frames.set(++serial,cb);return serial;};w.cancelAnimationFrame=id=>frames.delete(id);
 w.HTMLElement.prototype.getClientRects=function(){return this.closest('[hidden]')?[]:[{width:100,height:40}];};
 w.HTMLElement.prototype.scrollIntoView=function(options){scrolls.push(options);};d.body.style.overflow='auto';w.eval(bundle);
 const products=[{id:'p1',name:'牛骨 <原文>',unit:'袋',spec:'2kg/袋',image:'/api/images/synthetic',category:'冷冻品'},
  {id:'p2',name:'含税商品',unit:'袋',category:'冷冻品'},
  {id:'p3',name:'税率待确认商品',unit:'袋',category:'常温品'}];
 const quotes={p1:{price:100,taxBasis:'exclusive',taxRate:.08},p2:{price:110,taxBasis:'inclusive',taxRate:.1},p3:{price:50,taxBasis:'unspecified',taxRate:null}};
 const model={state:{cart:{...cart},cartUnits:{},cartNote:'已保存备注',cartDeliveryDate:'2030-01-02'},getProduct:id=>products.find(p=>p.id===id),getStore:()=>({id:'s1',name:'合成门店'}),getCartUnit:()=> '袋',getUnitOrderableStock:()=>20,getUnitQuote:(storeId,id)=>quotes[id]};
 const ui={role:'client',page:'products',mobileCartOpen:false,cartSubmitting:false};
 const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const button=(label,action,kind='',extra='')=>`<button class="btn ${kind}" data-action="${action}" ${extra}>${label}</button>`;
 const qtyControl=(id,qty,max)=>`<div class="qty-control"><button data-action="cart-minus" data-id="${id}" ${qty===0?'disabled':''}>−</button><input type="number" data-cart-input="${id}" value="${qty}"><button data-action="cart-plus" data-id="${id}" ${qty>=max?'disabled':''}>+</button></div>`;
 const cartItems=()=>products.filter(p=>model.state.cart[p.id]>0).map(p=>({product:p,qty:model.state.cart[p.id],unit:'袋',price:quotes[p.id].price}));
 const ctx={app,model,ui,escape:esc,money:v=>'¥'+v,icon:()=>'<svg></svg>',button,activeStore:()=>model.getStore('s1'),cartItems,cartTotal:()=>cartItems().reduce((n,i)=>n+i.qty*i.price,0),qtyControl,
  hasOverlay:()=>overlay,syncSubmission:()=>{syncCalls++;if(ui.cartSubmitting)app.querySelectorAll('[data-cart-input],#delivery-date,#order-note,.cart-panel button').forEach(el=>el.disabled=true);}};
 const api=w.StoreCart.createStoreCartUI(ctx);
 app.innerHTML=`<nav class="sidebar"><button id="outside">商品</button></nav><header class="topbar" inert></header><div class="page-heading">${api.heading()}</div><div class="client-banner"></div><div class="client-product-list">${products.map(p=>qtyControl(p.id,model.state.cart[p.id]||0,20)).join('')}</div>${api.panel()}${api.bar()}<footer class="page-footer"></footer>`;
 api.sync();
 const flush=()=>{const callbacks=[...frames.values()];frames.clear();callbacks.forEach(fn=>fn());};
 t.after(()=>{api.close();flush();w.close();assert.deepEqual(errors,[]);});
 return {w,d,app,api,ui,model,quotes,flush,scrolls,setMobile:value=>mobile=value,setOverlay:value=>overlay=value,syncCalls:()=>syncCalls};
}

test('the desktop aside and mobile sheet reuse one cart form and preserve date and note inputs',t=>{
 const h=fixture(t),panel=h.app.querySelector('.cart-panel'),date=h.d.getElementById('delivery-date'),note=h.d.getElementById('order-note');
 assert.equal(h.d.querySelectorAll('#delivery-date').length,1);assert.equal(h.d.querySelectorAll('#order-note').length,1);
 const opener=h.d.getElementById('outside');opener.focus();h.api.open();h.flush();
 assert.equal(h.app.querySelector('.cart-panel'),panel);assert.equal(h.d.getElementById('delivery-date'),date);assert.equal(h.d.getElementById('order-note'),note);
 assert.equal(panel.getAttribute('role'),'dialog');assert.equal(panel.getAttribute('aria-modal'),'true');assert.equal(h.app.querySelector('.mobile-cart-bar').hidden,true);
 assert.equal(date.value,'2030-01-02');assert.equal(note.value,'已保存备注');
 h.api.close();assert.equal(h.d.activeElement,opener);assert.equal(h.app.querySelector('.cart-panel'),panel);assert.equal(h.app.querySelector('.mobile-cart-bar').hidden,false);
 h.setMobile(false);h.api.sync();h.api.open();h.flush();assert.equal(h.ui.mobileCartOpen,false);assert.equal(panel.getAttribute('role'),null);assert.equal(h.scrolls.length,1);
 assert.equal(h.d.getElementById('delivery-date'),date);assert.equal(h.d.getElementById('order-note'),note);
});

test('the empty cart keeps its bottom bar node through first item and removal',t=>{
 const h=fixture(t,{cart:{}}),bar=h.app.querySelector('.mobile-cart-bar');
 assert.ok(bar);assert.equal(bar.querySelector('.btn').disabled,true);assert.equal(bar.querySelector('[data-cart-count]').hidden,true);
 h.model.state.cart.p1=1;h.api.refresh();assert.equal(h.app.querySelector('.mobile-cart-bar'),bar);assert.equal(bar.querySelector('.btn').disabled,false);assert.equal(bar.querySelector('[data-cart-count]').textContent,'1');
 delete h.model.state.cart.p1;h.api.refresh();assert.equal(h.app.querySelector('.mobile-cart-bar'),bar);assert.equal(bar.querySelector('.btn').disabled,true);assert.equal(h.app.querySelector('.cart-empty').hidden,false);
 assert.equal(h.d.querySelectorAll('#delivery-date').length,1);assert.equal(h.d.querySelectorAll('#order-note').length,1);
});

test('refresh synchronizes duplicate product quantities without replacing or overwriting the active input or draft fields',t=>{
 const h=fixture(t),panel=h.app.querySelector('.cart-panel'),active=panel.querySelector('[data-cart-input="p1"]'),outside=h.app.querySelector('.client-product-list [data-cart-input="p1"]'),date=h.d.getElementById('delivery-date'),note=h.d.getElementById('order-note');
 h.api.open();h.flush();active.focus();active.value='3';note.value='正在编辑的备注';date.value='2030-01-05';h.model.state.cart.p1=3;h.api.refresh();
 assert.equal(panel.querySelector('[data-cart-input="p1"]'),active);assert.equal(h.d.activeElement,active);assert.equal(active.value,'3');assert.equal(outside.value,'3');
 assert.equal(h.d.getElementById('order-note'),note);assert.equal(note.value,'正在编辑的备注');assert.equal(h.d.getElementById('delivery-date'),date);assert.equal(date.value,'2030-01-05');
 assert.equal(panel.querySelector('.cart-line-amount').textContent,'¥300');assert.equal(h.app.querySelector('[data-cart-total]').textContent,'¥300');
 h.model.state.cart.p2=1;h.api.refresh();assert.equal(h.d.querySelectorAll('#delivery-date').length,1);assert.equal(panel.querySelector('[data-cart-input="p1"]'),active);
 delete h.model.state.cart.p1;h.api.refresh();assert.equal(panel.querySelector('[data-cart-line="p1"]'),null);assert.equal(h.d.activeElement,panel.querySelector('.cart-sheet-close'));
});

test('cart amounts use each real inclusive or exclusive tax quote and retain unknown tax',t=>{
 const h=fixture(t,{cart:{p1:2,p2:1}}),summary=h.app.querySelector('.cart-summary');
 assert.match(summary.textContent,/商品小计¥310/);assert.match(summary.textContent,/消费税（8%）¥16/);assert.match(summary.textContent,/消费税（10%）¥10/);assert.match(summary.textContent,/含税商品金额¥326/);
 h.model.state.cart.p3=1;h.api.refresh();const unknown=h.app.querySelector('.cart-summary');assert.match(unknown.textContent,/商品小计¥360/);assert.match(unknown.textContent,/消费税（8%）¥16/);assert.match(unknown.textContent,/消费税（10%）¥10/);assert.match(unknown.textContent,/含税商品金额待确认/);assert.match(unknown.textContent,/部分商品税率待确认/);
 assert.equal(h.model.state.cart.p1,2);assert.equal(h.quotes.p3.taxRate,null);
});

test('refresh reapplies the submission lock after updating quantities and actions',t=>{
 const h=fixture(t);h.ui.cartSubmitting=true;h.model.state.cart.p1=4;h.api.refresh();assert.equal(h.syncCalls(),1);
 for(const selector of ['#delivery-date','#order-note','.cart-panel [data-cart-input]','.cart-panel [data-action="submit-order"]','.client-product-list [data-cart-input]'])assert.equal(h.app.querySelector(selector).disabled,true,selector);
 h.api.refresh();assert.equal(h.syncCalls(),2);assert.equal(h.app.querySelector('[data-action="submit-order"]').disabled,true);
});

test('mobile focus and inert state yield to a nested overlay, then restore original background state on close',t=>{
 const h=fixture(t),opener=h.d.getElementById('outside'),sidebar=h.app.querySelector('.sidebar'),topbar=h.app.querySelector('.topbar'),panel=h.app.querySelector('.cart-panel');
 opener.focus();h.api.open();h.flush();assert.equal(sidebar.hasAttribute('inert'),true);assert.equal(topbar.hasAttribute('inert'),true);assert.equal(h.d.body.style.overflow,'hidden');assert.equal(h.d.activeElement,panel.querySelector('.cart-sheet-close'));
 h.setOverlay(true);h.api.sync();assert.equal(panel.inert,true);assert.equal(panel.getAttribute('aria-modal'),'false');
 const nestedEscape=new h.w.KeyboardEvent('keydown',{key:'Escape',cancelable:true});assert.equal(h.api.handleKeydown(nestedEscape),false);assert.equal(nestedEscape.defaultPrevented,false);assert.equal(h.ui.mobileCartOpen,true);
 h.setOverlay(false);h.api.sync();assert.equal(panel.inert,false);assert.equal(panel.getAttribute('aria-modal'),'true');
 const escape=new h.w.KeyboardEvent('keydown',{key:'Escape',cancelable:true});assert.equal(h.api.handleKeydown(escape),true);assert.equal(escape.defaultPrevented,true);assert.equal(sidebar.hasAttribute('inert'),false);assert.equal(topbar.hasAttribute('inert'),true);assert.equal(h.d.body.style.overflow,'auto');assert.equal(h.d.activeElement,opener);
});

test('mobile sheet keyboard focus wraps without changing quantities or draft fields',t=>{
 const h=fixture(t);h.api.open();h.flush();const first=h.app.querySelector('.cart-panel [data-action="clear-cart"]'),last=h.app.querySelector('.cart-panel [data-action="submit-order"]');
 first.focus();const back=new h.w.KeyboardEvent('keydown',{key:'Tab',shiftKey:true,cancelable:true});h.api.handleKeydown(back);assert.equal(back.defaultPrevented,true);assert.equal(h.d.activeElement,last);
 const forward=new h.w.KeyboardEvent('keydown',{key:'Tab',cancelable:true});h.api.handleKeydown(forward);assert.equal(forward.defaultPrevented,true);assert.equal(h.d.activeElement,first);assert.equal(h.model.state.cart.p1,2);
});

test('a pending date focus cannot open a picker after the cart is closed or the page changes',t=>{
 const h=fixture(t),panel=h.app.querySelector('.cart-panel');let opened=0;
 panel.querySelector('#delivery-date').insertAdjacentHTML('afterend','<button type="button" class="ui-date-trigger">日期</button>');panel.querySelector('.ui-date-trigger').addEventListener('click',()=>opened++);
 h.api.open(true);h.api.close();h.flush();assert.equal(opened,0);
 h.api.open(true);h.ui.page='my-orders';h.api.sync();h.flush();assert.equal(opened,0);
 h.ui.page='products';h.api.open(true);h.flush();assert.equal(opened,1);
});
