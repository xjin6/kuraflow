import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {JSDOM,VirtualConsole} from 'jsdom';
import {setImmediate as tick} from 'node:timers/promises';
import {projectRoot} from '../../scripts/lib/project-paths.mjs';

const bundle=(await build({stdin:{contents:`export {createBusinessUI} from './src/features/catalogue/business-ui.js'; export {KitchenModel} from './src/shared/data.js'; export {initSelectControls} from './src/ui/ui-controls.js';`,resolveDir:projectRoot},bundle:true,write:false,format:'iife',globalName:'Ordering',logLevel:'silent',plugins:[{name:'empty-seed',setup(b){b.onResolve({filter:/business-data\.js$/},()=>({path:projectRoot+'/src/shared/cloud-seed.js'}));}}]})).outputFiles[0].text;
function fixture(t,description='',{mobile=false}={}){
 const errors=[],console=new VirtualConsole();console.on('jsdomError',e=>errors.push(e));
 const dom=new JSDOM(`<style>.ordering-filterbar{position:sticky}${mobile?'.ordering-products-scroll{overflow-y:auto}':''}</style><main></main><div id="overlay-root"></div>`,{url:'https://ordering.example.test',runScripts:'outside-only',pretendToBeVisual:true,virtualConsole:console});
 const w=dom.window,d=w.document,frames=new Map(),scrolls=[];let id=0;
 w.matchMedia=()=>({matches:false,addEventListener(){},removeEventListener(){}});
 w.requestAnimationFrame=cb=>{frames.set(++id,cb);return id;};w.cancelAnimationFrame=key=>frames.delete(key);
 Object.defineProperty(w,'scrollY',{value:1500,writable:true});w.scrollTo=options=>{scrolls.push(options);w.scrollY=options.top;};
 const rect=(top,height,width=388)=>({top,bottom:top+height,left:16,right:16+width,width,height,x:16,y:top});
 w.HTMLElement.prototype.getBoundingClientRect=function(){
  if(this.matches('.topbar'))return rect(0,52);if(this.matches('.ordering-filterbar'))return rect(52,100);if(this.matches('.quick-order-table'))return rect(350-w.scrollY,800);if(this.matches('.ui-select-trigger'))return rect(200,28,52);
  if(this.matches('.ordering-products-scroll'))return rect(152,240,314);
  if(this.matches('.ordering-category-nav'))return rect(152,160,74);
  if(this.matches('.ordering-category-nav > .chip')){const nav=this.parentElement,index=[...nav.querySelectorAll('.chip')].indexOf(this);return rect(152+index*54-nav.scrollTop,54,74);}
  if(this.matches('[data-ordering-category]')){const pane=this.closest('.ordering-products-scroll'),index=[...pane.querySelectorAll('[data-ordering-category]')].indexOf(this);return rect(152+40+index*260-pane.scrollTop,32,314);}
  return rect(0,0);
 };
 w.eval(bundle);
 const model=Object.assign(Object.create(w.Ordering.KitchenModel.prototype),{state:{products:[{id:'p1',name:'商品甲',category:'冷冻品',unit:'KG',spec:'15KG/箱',image:'/api/images/test',description,saleUnits:[{unit:'KG',perBase:1},{unit:'箱',perBase:1/15}]},{id:'p2',name:'商品乙',category:'常温品',unit:'袋',spec:'袋'}],stores:[{id:'s1',name:'门店'}],prices:{s1:{p1:100,p2:50}},quoteMeta:{},unitQuotes:{},inventory:{},storeAllocations:{},orders:[],cart:{},cartUnits:{},activeStoreId:'s1'}});
 const ui={role:'client',page:'products',category:'全部商品',query:''};
 const escape=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 let business;const qtyCalls=[];
 const ctx={isCloud:true,model,ui,escape,money:String,icon:()=>'<svg></svg>',button:(label,action)=>`<button data-action="${action}">${label}</button>`,activeStore:()=>model.getStore('s1'),titleHeading:()=>'',clientStoreSelect:()=>'',clientStoreHeader:()=>'',cartPanel:()=>'',qtyControl:(productId,qty,max)=>{qtyCalls.push({productId,qty,max});return `<div class="qty-control"><button data-action="cart-minus" data-id="${productId}" ${qty===0?'disabled':''}>−</button><input type="number" data-cart-input="${productId}" value="${qty}"><button data-action="cart-plus" data-id="${productId}">+</button></div>`;},mobileCartBar:()=>'',emptyState:()=>'<p>空</p>',render:()=>{d.querySelector('main').innerHTML='<header class="topbar"></header>'+business.clientProductsPage();const pane=d.querySelector('.ordering-products-scroll');if(mobile&&pane){const groups=pane.querySelectorAll('[data-ordering-category]').length;Object.defineProperties(pane,{clientHeight:{configurable:true,value:240},scrollHeight:{configurable:true,value:groups*260+160}});}business.syncOrderingCategorySpy();},modal:(title,body,footer)=>{d.getElementById('overlay-root').innerHTML=`<section class="modal" role="dialog"><h2>${title}</h2>${body}${footer}</section>`;}};
 business=w.Ordering.createBusinessUI(ctx);ctx.render();
 d.addEventListener('click',e=>{const el=e.target.closest('[data-action]');if(el)business.handleAction(el.dataset.action,el);});
 const flush=()=>{const pending=[...frames.values()];frames.clear();pending.forEach(cb=>cb());};
 t.after(()=>{w.close();assert.deepEqual(errors,[]);});
 return {w,d,ui,model,business,ctx,flush,scrolls,qtyCalls};
}

test('switching a scrolled category aligns the new list below the sticky header and filters',t=>{
 const {d,flush,scrolls}=fixture(t);
 d.querySelector('[data-category="常温品"]').click();flush();
 assert.equal(d.querySelector('.quick-name').textContent,'商品乙');assert.equal(scrolls.length,1);assert.equal(scrolls[0].top,190);
 assert.equal(scrolls[0].behavior,'instant');
});
test('rapid category changes use the final selection, and a pending scroll cannot move another page',t=>{
 const {d,ui,flush,scrolls}=fixture(t);
 d.querySelector('[data-category="冷冻品"]').click();d.querySelector('[data-category="常温品"]').click();flush();assert.equal(scrolls.length,1);
 d.querySelector('[data-category="全部商品"]').click();ui.page='my-orders';flush();assert.equal(scrolls.length,1);
});
test('phone category selection returns the product pane to the start while retaining category navigation position',t=>{
 const {w,d,flush,scrolls}=fixture(t,'',{mobile:true});
 d.querySelector('.ordering-category-nav').scrollTop=94;
 d.querySelector('.ordering-products-scroll').scrollTop=640;
 d.querySelector('[data-category="常温品"]').click();
 // A layout or draft-restoration pass can set the new element's position
 // before the category animation frame runs. The final location must win.
 d.querySelector('.ordering-products-scroll').scrollTop=360;flush();
 assert.equal(d.querySelector('.ordering-products-scroll').scrollTop,0);
 assert.equal(d.querySelector('.ordering-category-nav').scrollTop,94);
 assert.equal(d.querySelector('[data-category="常温品"]').getAttribute('aria-pressed'),'true');
 assert.equal(d.querySelector('.quick-name').textContent,'商品乙');
 assert.deepEqual(scrolls,[]);assert.equal(w.scrollY,1500);
});
test('rapid phone category changes keep the latest selection and do not scroll a page opened before the frame',t=>{
 const {d,ui,flush,scrolls}=fixture(t,'',{mobile:true});
 d.querySelector('.ordering-category-nav').scrollTop=81;
 d.querySelector('[data-category="冷冻品"]').click();
 d.querySelector('[data-category="常温品"]').click();flush();
 assert.equal(d.querySelector('.quick-name').textContent,'商品乙');
 assert.equal(d.querySelector('.ordering-category-nav').scrollTop,81);
 assert.equal(d.querySelector('.ordering-products-scroll').scrollTop,0);
 d.querySelector('[data-category="全部商品"]').click();ui.page='my-orders';
 d.querySelector('.ordering-products-scroll').scrollTop=215;flush();
 assert.equal(d.querySelector('.ordering-products-scroll').scrollTop,215);assert.deepEqual(scrolls,[]);
});
test('all-products phone scroll-spy follows visible categories without filtering or replacing products',t=>{
 const {w,d,ui,model,flush}=fixture(t,'',{mobile:true}),pane=d.querySelector('.ordering-products-scroll'),nav=d.querySelector('.ordering-category-nav');
 const rows=[...d.querySelectorAll('.quick-order-row')],cart=model.state.cart,url=w.location.href;
 const active=()=>d.querySelector('.ordering-category-nav > .chip.active')?.dataset.category;
 assert.equal(active(),'全部商品');assert.equal(d.querySelector('[data-category="全部商品"]').getAttribute('aria-pressed'),'true');

 pane.scrollTop=52;pane.dispatchEvent(new w.Event('scroll'));assert.equal(active(),'全部商品');flush();
 assert.equal(active(),'冷冻品');assert.equal(d.querySelector('[data-category="冷冻品"]').getAttribute('aria-current'),'location');
 assert.equal(d.querySelector('[data-category="冷冻品"]').getAttribute('aria-pressed'),'false');assert.equal(d.querySelector('[data-category="全部商品"]').getAttribute('aria-pressed'),'true');
 assert.equal(ui.category,'全部商品');assert.equal(pane.scrollTop,52);assert.deepEqual([...d.querySelectorAll('.quick-order-row')],rows);assert.equal(model.state.cart,cart);assert.equal(w.location.href,url);

 pane.scrollTop=314;pane.dispatchEvent(new w.Event('scroll'));flush();
 assert.equal(active(),'常温品');assert.equal(ui.category,'全部商品');assert.ok(nav.scrollTop>0);assert.equal(pane.scrollTop,314);
 pane.scrollTop=0;pane.dispatchEvent(new w.Event('scroll'));flush();
 assert.equal(active(),'全部商品');assert.equal(d.querySelector('[aria-current="location"]'),null);
});
test('phone scroll-spy coalesces rapid scrolling and forces the final short category at the bottom',t=>{
 const {w,d,ui,flush}=fixture(t,'',{mobile:true}),pane=d.querySelector('.ordering-products-scroll');
 const active=()=>d.querySelector('.ordering-category-nav > .chip.active')?.dataset.category;
 pane.scrollTop=52;pane.dispatchEvent(new w.Event('scroll'));
 pane.scrollTop=314;pane.dispatchEvent(new w.Event('scroll'));
 assert.equal(active(),'全部商品');flush();assert.equal(active(),'常温品');
 pane.scrollTop=pane.scrollHeight-pane.clientHeight;pane.dispatchEvent(new w.Event('scroll'));flush();
 assert.equal(active(),'常温品');assert.equal(ui.category,'全部商品');
});
test('scroll-spy visual state cannot replace explicit category filtering or survive an old pane',t=>{
 const {w,d,ui,ctx,flush}=fixture(t,'',{mobile:true});let pane=d.querySelector('.ordering-products-scroll');
 pane.scrollTop=314;pane.dispatchEvent(new w.Event('scroll'));flush();assert.equal(d.querySelector('.chip.active').dataset.category,'常温品');
 d.querySelector('[data-category="冷冻品"]').click();flush();pane=d.querySelector('.ordering-products-scroll');
 assert.equal(ui.category,'冷冻品');assert.equal(d.querySelector('.chip.active').dataset.category,'冷冻品');assert.equal(d.querySelector('[data-category="冷冻品"]').getAttribute('aria-pressed'),'true');assert.equal(d.querySelector('[aria-current="location"]'),null);assert.deepEqual([...d.querySelectorAll('.quick-name')].map(node=>node.textContent),['商品甲']);assert.equal(pane.scrollTop,0);

 d.querySelector('[data-category="全部商品"]').click();flush();const old=d.querySelector('.ordering-products-scroll');
 old.scrollTop=314;old.dispatchEvent(new w.Event('scroll'));ctx.render();const current=d.querySelector('.ordering-products-scroll');flush();
 assert.notEqual(current,old);assert.equal(ui.category,'全部商品');assert.equal(d.querySelector('.chip.active').dataset.category,'全部商品');
 current.scrollTop=314;current.dispatchEvent(new w.Event('scroll'));flush();assert.equal(d.querySelector('.chip.active').dataset.category,'常温品');
});
test('search results pause category scroll-spy and keep the logical selection',t=>{
 const {w,d,ui,ctx,flush}=fixture(t,'',{mobile:true});ui.query='商品';ctx.render();const pane=d.querySelector('.ordering-products-scroll'),rows=[...d.querySelectorAll('.quick-order-row')];
 pane.scrollTop=314;pane.dispatchEvent(new w.Event('scroll'));flush();
 assert.equal(ui.category,'全部商品');assert.equal(d.querySelector('.ordering-category-nav > .chip.active').dataset.category,'全部商品');assert.equal(d.querySelector('[aria-current="location"]'),null);assert.deepEqual([...d.querySelectorAll('.quick-order-row')],rows);
});
test('store search spans categories and clearing it restores the selected category without changing the cart',t=>{
 const {d,ui,ctx,model}=fixture(t);ui.category='常温品';ui.query='商品甲';model.state.cart={p2:3};
 ctx.render();assert.equal(d.querySelector('.ordering-results-heading strong').textContent,'搜索结果');
 assert.deepEqual([...d.querySelectorAll('.quick-name')].map(el=>el.textContent),['商品甲']);
 assert.equal(d.getElementById('product-search').value,'商品甲');assert.equal(model.state.cart.p2,3);
 ui.query='';ctx.render();assert.deepEqual([...d.querySelectorAll('.quick-name')].map(el=>el.textContent),['商品乙']);
 assert.equal(model.state.cart.p2,3);assert.equal(d.querySelector('[data-category="常温品"]').getAttribute('aria-pressed'),'true');
});
test('category ordering contains only orderable catalogue entries and one set of real unit and quantity controls',t=>{
 const {d,model,ctx}=fixture(t);
 model.state.products.push({id:'unquoted',name:'未报价保留档案',category:'无报价类别',unit:'袋'},
   {id:'deleted',name:'已删除档案',category:'已删除类别',unit:'袋',deletedAt:'2026-11-01'},
   {id:'hidden',name:'目录隐藏档案',category:'隐藏类别',unit:'袋',catalogueHidden:true});
 Object.assign(model.state.prices.s1,{unquoted:null,deleted:100,hidden:100});model.getProduct('p1').costPrice=987654;
 ctx.render();
 assert.deepEqual([...d.querySelectorAll('.quick-name')].map(el=>el.textContent),['商品甲','商品乙']);
 assert.equal(d.querySelectorAll('[data-cart-input="p1"]').length,1);assert.equal(d.querySelectorAll('[data-cart-input="p2"]').length,1);
 assert.equal(d.querySelectorAll('[data-cart-unit="p1"]').length,1);assert.equal(d.querySelector('[data-cart-unit="p2"]'),null);
 const single=d.querySelector('[data-cart-input="p2"]').closest('.quick-order-row');assert.equal(single.querySelector('.sale-unit-value').textContent,'袋');
 assert.deepEqual([...d.querySelectorAll('[data-cart-unit="p1"] option')].map(el=>el.value),['KG','箱']);
 assert.doesNotMatch(d.querySelector('main').textContent,/未报价保留档案|已删除档案|目录隐藏档案|无报价类别|987654|常购|按上次数量/);
});
test('quantity controls receive selected-unit availability and saved quantities without converting the order draft',t=>{
 const {d,model,ctx,qtyCalls}=fixture(t);model.state.inventory.p1=100;model.state.storeAllocations.s1={p1:31};
 model.state.cartUnits.p1='箱';model.state.cart.p1=1;qtyCalls.length=0;ctx.render();
 assert.deepEqual(qtyCalls.find(row=>row.productId==='p1'),{productId:'p1',qty:1,max:2});
 const row=d.querySelector('[data-cart-input="p1"]').closest('.quick-order-row');assert.equal(row.querySelector('.quick-price strong').textContent,'1500');assert.equal(row.querySelector('.quick-amount').textContent,'1500');
 assert.equal(row.querySelector('.sale-unit-select').value,'箱');assert.equal(model.state.cart.p1,1);
});
test('table product photos and names open shared large-image details with escaped optional description',t=>{
 const {d}=fixture(t,'冷藏保存\n<b>原文</b>');
 d.querySelector('.quick-product-photo').click();
 assert.ok(d.querySelector('.client-product-details .product-detail-image'));
 assert.equal(d.querySelector('.product-detail-description').textContent,'冷藏保存\n<b>原文</b>');assert.equal(d.querySelector('.product-detail-description b'),null);
 d.querySelector('.quick-name').click();assert.ok(d.querySelector('.client-product-details'));
});
test('a product without a description adds no empty description section',t=>{
 const {d}=fixture(t);d.querySelector('.quick-product-photo').click();assert.equal(d.querySelector('.product-detail-description'),null);
});
test('unit popup stays compact and keyboard-operable while normal selects keep their existing width',async t=>{
 const {w,d}=fixture(t);d.body.insertAdjacentHTML('beforeend','<select id="normal"><option>A</option><option>B</option></select>');w.Ordering.initSelectControls();await tick();
 const trigger=d.querySelector('.sale-unit-picker .ui-select-trigger');trigger.click();
 assert.equal(d.querySelector('.ui-select-menu').style.width,'80px');assert.ok(d.querySelector('.ui-select-menu-unit'));
 trigger.dispatchEvent(new w.KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));trigger.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
 assert.equal(d.querySelector('.sale-unit-select').value,'箱');assert.equal(d.querySelector('.ui-select-menu'),null);
 d.querySelector('#normal').parentElement.querySelector('.ui-select-trigger').click();assert.equal(d.querySelector('.ui-select-menu').style.width,'180px');assert.equal(d.querySelector('.ui-select-menu-unit'),null);
});

test('leaving unlimited stock asks for a current count and never labels a blank value as uncounted',async t=>{
 const {d,ui,model,business}=fixture(t);ui.role='admin';model.getProduct('p1').stockUnlimited=true;
 d.querySelector('main').innerHTML='<div data-catalogue-row="p1"><div class="inventory-display"><button data-id="p1" data-kind="warehouse" data-store="s1"></button></div></div>';
 await business.handleAction('edit-inventory-cell',d.querySelector('.inventory-display button'));
 const form=d.querySelector('.inventory-editor'),toggle=form.elements.unlimited;
 assert.equal(form.elements.quantity.disabled,true);assert.equal(form.elements.quantity.required,false);
 toggle.checked=false;business.handleInlineChange(toggle);
 assert.equal(form.elements.quantity.disabled,false);assert.equal(form.elements.quantity.required,true);
 assert.match(form.querySelector('[data-inventory-conversion]').textContent,/从无限库存改为有限库存时，请填写当前盘点总量/);
 assert.doesNotMatch(form.querySelector('[data-inventory-conversion]').textContent,/留空表示未盘点/);
 form.elements.quantity.value='';business.handleInlineChange(form.elements.quantity);
 assert.equal(form.elements.quantity.required,true);
 toggle.checked=true;business.handleInlineChange(toggle);assert.equal(form.elements.quantity.required,false);
});

test('package hints use stored exact factors instead of rounded fractions of a box',t=>{
 const {d}=fixture(t);assert.match(d.querySelector('.quick-unit-equations').textContent.replace(/\s/g,''),/1箱=15KG/);assert.doesNotMatch(d.querySelector('.quick-unit-equations').textContent,/0\.066667/);
});
