import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {JSDOM,VirtualConsole} from 'jsdom';
import {setImmediate as tick} from 'node:timers/promises';

const bundle=(await build({entryPoints:['src/ui/ui-controls.js'],bundle:true,write:false,format:'iife',globalName:'Controls',logLevel:'silent'})).outputFiles[0].text;
const motionBundle=(await build({entryPoints:['src/ui/ui-motion.js'],bundle:true,write:false,format:'iife',globalName:'Motion',logLevel:'silent'})).outputFiles[0].text;
function setup(t,html){
 const errors=[],console=new VirtualConsole();console.on('jsdomError',e=>errors.push(e));
 const dom=new JSDOM(html,{url:'https://controls.test',pretendToBeVisual:true,runScripts:'outside-only',virtualConsole:console});
 t.after(()=>{dom.window.close();assert.deepEqual(errors,[]);});
 const w=dom.window,d=w.document;w.eval(bundle);w.Controls.initSelectControls();return {w,d};
}
const selectHTML='<label>报价方案<select data-scope="pricing"><option value="a">通用报价</option><option value="b">饮品报价</option></select></label>';
test('calendar adds async order badges without replacing the focused day or changing the selected date',async t=>{
 const {w,d}=setup(t,'<label>配送日期<input id="admin-date" type="date" value="2026-11-05"></label>');let resolve,calls=0;
 w.Controls.setCalendarDayCountsProvider(input=>input.id==='admin-date'?{key:'admin',load:()=>{calls++;return new Promise(done=>{resolve=done;});}}:null);
 d.querySelector('.ui-date-trigger').click();await tick();const selected=d.querySelector('[data-date="2026-11-05"]');assert.equal(d.activeElement,selected);
 resolve({counts:[{date:'2026-11-05',count:3},{date:'2026-11-08',count:140}]});await tick();
 assert.equal(d.querySelector('[data-date="2026-11-05"]'),selected);assert.equal(d.activeElement,selected);assert.match(selected.getAttribute('aria-label'),/3 笔订单/);assert.equal(selected.querySelector('.ui-calendar-order-count').textContent,'3');assert.equal(d.querySelector('[data-date="2026-11-08"] .ui-calendar-order-count').textContent,'99+');assert.equal(d.querySelector('input').value,'2026-11-05');
 selected.dispatchEvent(new w.KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));await tick();assert.equal(calls,1,'moving within a visible month should reuse its data');
 d.querySelector('[data-date="2026-11-08"]').click();assert.equal(d.querySelector('input').value,'2026-11-08');
});
test('calendar ignores late month responses and reports failed counts without blocking date entry',async t=>{
 const {w,d}=setup(t,'<input type="date" value="2026-11-05">');const requests=[];
 w.Controls.setCalendarDayCountsProvider(()=>({key:'store-a',load:args=>new Promise((resolve,reject)=>requests.push({...args,resolve,reject}))}));
 d.querySelector('.ui-date-trigger').click();await tick();d.querySelector('[data-calendar-action="next"]').click();await tick();assert.equal(requests.length,2);assert.equal(requests[0].signal.aborted,true);
 requests[0].resolve({counts:[{date:'2026-12-05',count:99}]});requests[1].resolve({counts:[{date:'2026-12-05',count:2}]});await tick();assert.equal(d.querySelector('[data-date="2026-12-05"] .ui-calendar-order-count').textContent,'2');
 d.querySelector('[data-calendar-action="next"]').click();await tick();requests[2].reject(Error('offline'));await tick();assert.equal(d.querySelector('.ui-calendar-count-status').textContent,'订单数暂不可用');assert.equal(d.querySelector('[data-date="2027-01-05"]').disabled,false);
});
test('calendar supports repeated selections and closes on outside press without reopening',async t=>{
 const {w,d}=setup(t,'<main><input id="date" type="date" value="2026-11-02"></main><button id="outside">Outside</button>');
 d.addEventListener('change',event=>{if(event.target.id==='date')d.querySelector('main').innerHTML=`<input id="date" type="date" value="${event.target.value}">`;});
 d.querySelector('.ui-date-trigger').click();const menu=d.querySelector('.ui-calendar');
 for(const date of ['2026-11-03','2026-11-04']){d.querySelector(`[data-date="${date}"]`).click();await tick();assert.equal(d.querySelector('.ui-calendar'),menu);assert.equal(d.querySelector('input').value,date);assert.equal(d.querySelector(`[data-date="${date}"]`).getAttribute('aria-selected'),'true');}
 d.querySelector('#outside').dispatchEvent(new w.Event('pointerdown',{bubbles:true}));await tick();assert.equal(d.querySelector('.ui-calendar'),null);
 d.querySelector('.ui-date-trigger').click();d.querySelector('.ui-calendar').dispatchEvent(new w.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await tick();assert.equal(d.querySelector('.ui-calendar'),null);
});
test('select names contain only the visible field label, not the complete option list',async t=>{
 const {d}=setup(t,selectHTML);const select=d.querySelector('select'),trigger=d.querySelector('.ui-select-trigger');
 assert.equal(trigger.getAttribute('aria-label'),'报价方案');select.value='b';select.dispatchEvent(new d.defaultView.Event('change',{bubbles:true}));await tick();assert.equal(trigger.getAttribute('aria-label'),'报价方案');
});
test('described-by associations are updated and removed when the native select changes',async t=>{
 const {d}=setup(t,'<label>门店<select aria-describedby="help"><option>A</option><option>B</option></select></label><p id="help">提示</p>');
 const select=d.querySelector('select'),trigger=d.querySelector('.ui-select-trigger');assert.equal(trigger.getAttribute('aria-describedby'),'help');select.removeAttribute('aria-describedby');await tick();assert.equal(trigger.hasAttribute('aria-describedby'),false);
});
test('an open select cannot commit after its fieldset becomes disabled and re-enables correctly',async t=>{
 const {d}=setup(t,'<fieldset>'+selectHTML+'</fieldset>');const fieldset=d.querySelector('fieldset'),select=d.querySelector('select'),trigger=d.querySelector('.ui-select-trigger');trigger.click();const option=d.querySelector('[role="option"][data-index="1"]');
 fieldset.disabled=true;option.click();assert.equal(select.value,'a');await tick();assert.equal(d.querySelector('.ui-select-menu'),null);assert.equal(trigger.disabled,true);
 fieldset.disabled=false;await tick();assert.equal(trigger.disabled,false);trigger.click();assert.ok(d.querySelector('.ui-select-menu'));
});
test('disabled fieldsets keep native first-legend exceptions operable',async t=>{
 const {d}=setup(t,'<fieldset disabled><legend>'+selectHTML+'</legend><select aria-label="受限字段"><option>A</option></select></fieldset>');const triggers=d.querySelectorAll('.ui-select-trigger');assert.equal(triggers[0].disabled,false);assert.equal(triggers[1].disabled,true);triggers[0].click();assert.ok(d.querySelector('.ui-select-menu'));
});
test('an open calendar cannot commit after its enclosing fieldset becomes disabled',async t=>{
 const {d}=setup(t,'<fieldset><label>截止日期<input type="date" value="2026-11-02"></label></fieldset>');const fieldset=d.querySelector('fieldset'),input=d.querySelector('input'),trigger=d.querySelector('.ui-date-trigger');trigger.click();const day=d.querySelector('[data-date="2026-11-03"]');assert.ok(day);
 fieldset.disabled=true;day.click();assert.equal(input.value,'2026-11-02');await tick();assert.equal(d.querySelector('.ui-calendar'),null);assert.equal(trigger.disabled,true);fieldset.disabled=false;await tick();assert.equal(trigger.disabled,false);
});
test('select rerenders preserve keyboard focus for stable data-field identities',async t=>{
 const {w,d}=setup(t,'<main><label>商品<select data-dispatch-field="productId" data-index="1"><option value="a">商品甲</option><option value="b">商品乙</option></select></label></main>');
 d.addEventListener('change',event=>{if(event.target.matches('select'))d.querySelector('main').innerHTML='<label>商品<select data-dispatch-field="productId" data-index="1"><option value="a">商品甲</option><option value="b" selected>商品乙</option></select></label>';});
 const trigger=d.querySelector('.ui-select-trigger');trigger.focus();trigger.click();trigger.dispatchEvent(new w.KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));trigger.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Enter',bubbles:true}));await tick();assert.equal(d.activeElement,d.querySelector('.ui-select-trigger'));assert.equal(d.querySelector('select').value,'b');
});
test('date rerenders keep the calendar open and focused for data-field identities without input IDs',async t=>{
 const {d}=setup(t,'<main><label>配送日期<input type="date" data-dispatch-field="deliveryDate" value="2026-11-02"></label></main>');
 d.addEventListener('change',event=>{if(event.target.matches('input[type="date"]'))d.querySelector('main').innerHTML='<label>配送日期<input type="date" data-dispatch-field="deliveryDate" value="2026-11-03"></label>';});
 d.querySelector('.ui-date-trigger').click();d.querySelector('[data-date="2026-11-03"]').click();await tick();assert.equal(d.activeElement,d.querySelector('.ui-calendar [data-date="2026-11-03"]'));assert.ok(d.querySelector('.ui-calendar'));assert.equal(d.querySelector('input').value,'2026-11-03');
});
test('a scrolled select remains within the visible viewport when a mobile keyboard covers its trigger',t=>{
 const {w,d}=setup(t,selectHTML);Object.defineProperty(w,'visualViewport',{value:{width:420,height:250,offsetTop:0,offsetLeft:0}});
 const rect={top:400,bottom:440,left:20,right:280,width:260,height:40};d.querySelector('.ui-select-trigger').getBoundingClientRect=()=>rect;
 Object.defineProperty(w.HTMLElement.prototype,'scrollHeight',{get(){return this.matches('.ui-select-options')?280:this.matches('.ui-select-menu')?292:0;},configurable:true});
 d.querySelector('.ui-select-trigger').click();const menu=d.querySelector('.ui-select-menu'),height=Math.min(292,parseFloat(menu.style.maxHeight));const top=parseFloat(menu.style.top)-(menu.style.transform==='translateY(-100%)'?height:0);assert.ok(top>=12);assert.ok(top+height<=238,`menu bottom ${top+height} exceeds visible viewport`);
});
for(const initializer of ['initSelectControls','initDateControls'])test(`${initializer} waits for a body without marking initialization complete early`,async t=>{
 const dom=new JSDOM('<body><label>门店<select><option>甲店</option></select></label><label>配送日期<input type="date" value="2026-11-02"></label></body>',{url:'https://controls.test',runScripts:'outside-only'});t.after(()=>dom.window.close());const w=dom.window,d=w.document,body=d.body;body.remove();w.eval(bundle);
 assert.doesNotThrow(()=>{w.Controls[initializer]();w.Controls[initializer]();});assert.equal(d.documentElement.dataset.dateControlsReady,undefined);
 d.documentElement.append(body);d.dispatchEvent(new w.Event('DOMContentLoaded'));await tick();assert.equal(d.querySelectorAll('.ui-date-trigger').length,1);assert.equal(d.querySelectorAll('.ui-select-trigger').length,initializer==='initSelectControls'?1:0);w.Controls[initializer]();assert.equal(d.querySelectorAll('.ui-date-trigger').length,1);
});
test('motion observer safely waits for a body and observes later popups',async t=>{
 const dom=new JSDOM('<body><main></main></body>',{url:'https://motion.test',pretendToBeVisual:true,runScripts:'outside-only'});t.after(()=>dom.window.close());const w=dom.window,d=w.document,body=d.body,root=d.querySelector('main'),animated=[];
 w.matchMedia=()=>({matches:false,addEventListener(){}});w.HTMLElement.prototype.animate=function(){animated.push(this);return {finished:Promise.resolve(),cancel(){}};};body.remove();w.eval(motionBundle);let motion;assert.doesNotThrow(()=>{motion=w.Motion.createUIMotion(root);});assert.doesNotThrow(()=>motion.capture());
 d.documentElement.append(body);d.dispatchEvent(new w.Event('DOMContentLoaded'));const popup=d.createElement('div');popup.className='toast';body.append(popup);await tick();assert.ok(animated.includes(popup));
});
