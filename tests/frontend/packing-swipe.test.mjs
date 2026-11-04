import {test} from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {installPackingSwipe} from '../../src/ui/packing-swipe.js';
function setup(t){const dom=new JSDOM('<main>'+[1,2].map(n=>`<div class="packing-swipe-row" data-packing-swipe><button class="packing-shortage-action" tabindex="-1" aria-hidden="true">缺货</button><div class="order-line"><span>商品${n}</span><button>配齐</button></div></div>`).join('')+'</main>');t.after(()=>{dom.window.close();delete globalThis.matchMedia;});globalThis.matchMedia=()=>({matches:true});const d=dom.window.document;installPackingSwipe(d);const rows=[...d.querySelectorAll('.packing-swipe-row')];const event=(node,type,x,y)=>{const e=new dom.window.Event(type,{bubbles:true,cancelable:true});Object.assign(e,{pointerType:'touch',pointerId:1,clientX:x,clientY:y});node.dispatchEvent(e);return e;};return {dom,d,rows,event};}
test('left swipe reveals only its shortage button; right swipe and Escape close it',t=>{
 const {dom,d,rows,event}=setup(t),target=rows[0].querySelector('span');event(target,'pointerdown',200,100);event(target,'pointermove',130,103);event(target,'pointerup',110,103);assert.equal(rows[0].classList.contains('is-open'),true);assert.equal(rows[0].querySelector('button').tabIndex,0);assert.equal(rows[1].classList.contains('is-open'),false);
 d.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));assert.equal(rows[0].classList.contains('is-open'),false);assert.equal(rows[0].querySelector('button').tabIndex,-1);
});
test('vertical scrolling, cancelled gestures and checkbox touches do not reveal actions',t=>{
 const {rows,event}=setup(t),target=rows[0].querySelector('span');event(target,'pointerdown',200,100);event(target,'pointermove',193,160);event(target,'pointerup',190,220);assert.equal(rows[0].classList.contains('is-open'),false);
 event(target,'pointerdown',200,100);event(target,'pointermove',130,101);event(target,'pointercancel',130,101);event(target,'pointerup',80,101);assert.equal(rows[0].classList.contains('is-open'),false);
 const check=rows[0].querySelector('.order-line button');event(check,'pointerdown',200,100);event(check,'pointermove',100,100);event(check,'pointerup',60,100);assert.equal(rows[0].classList.contains('is-open'),false);
});
