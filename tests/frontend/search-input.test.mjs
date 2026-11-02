import {test} from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {createSearchInput} from '../../src/ui/search-input.js';

function fixture(t) {
  const dom=new JSDOM('<main><input id="search"></main><input id="note"><button>Elsewhere</button>',{pretendToBeVisual:true});
  const w=dom.window,d=w.document,jobs=new Map(),values=[];let serial=0;
  w.setTimeout=fn=>{jobs.set(++serial,fn);return serial;};w.clearTimeout=id=>jobs.delete(id);
  const search=createSearchInput({root:d,ids:['search'],onSearch:value=>{
    values.push(value);d.querySelector('main').innerHTML='<input id="search">';d.getElementById('search').value=value;
  }});
  d.addEventListener('input',search.handleInput);
  const flush=()=>{const pending=[...jobs.values()];jobs.clear();pending.forEach(fn=>fn());};
  const input=(el,value,isComposing=false)=>{el.value=value;el.dispatchEvent(new w.InputEvent('input',{bubbles:true,isComposing}));};
  const compose=(el,type)=>el.dispatchEvent(new w.CompositionEvent(type,{bubbles:true}));
  t.after(()=>{search.destroy();w.close();});
  return {d,w,search,flush,input,compose,values};
}

test('composition cancels an earlier debounce and never replaces an active IME field',t=>{
  const {d,flush,input,compose,values}=fixture(t),field=d.getElementById('search');field.focus();
  input(field,'a');compose(field,'compositionstart');input(field,'aniu',true);flush();
  assert.equal(d.getElementById('search'),field);assert.deepEqual(values,[]);
  // Some browser input events omit isComposing; explicit composition state wins.
  input(field,'aniugu');flush();assert.deepEqual(values,[]);
  field.value='a牛骨';field.setSelectionRange(1,3,'backward');compose(field,'compositionend');flush();
  assert.deepEqual(values,['a牛骨']);assert.equal(d.activeElement,d.getElementById('search'));
  assert.equal(d.activeElement.selectionStart,1);assert.equal(d.activeElement.selectionEnd,3);
  assert.equal(d.activeElement.selectionDirection,'backward');
});
test('compositionend plus final input commits only once and keeps the final text',t=>{
  const {d,flush,input,compose,values}=fixture(t),field=d.getElementById('search');
  compose(field,'compositionstart');input(field,'niu',true);field.value='牛';compose(field,'compositionend');input(field,'牛骨');flush();
  assert.deepEqual(values,['牛骨']);
});
test('a second composition before debounce cancels the previous committed search',t=>{
  const {d,flush,input,compose,values}=fixture(t),field=d.getElementById('search');
  compose(field,'compositionstart');field.value='牛';compose(field,'compositionend');
  compose(field,'compositionstart');input(field,'牛gu',true);flush();assert.deepEqual(values,[]);
  field.value='牛骨';compose(field,'compositionend');flush();assert.deepEqual(values,['牛骨']);
});
test('plain typing, paste and clearing still debounce; stale inputs cannot render after navigation',t=>{
  const {d,flush,input,search,values}=fixture(t);let field=d.getElementById('search');
  input(field,'be');input(field,'beef');flush();assert.deepEqual(values,['beef']);
  field=d.getElementById('search');input(field,'');flush();assert.deepEqual(values,['beef','']);
  field=d.getElementById('search');input(field,'paste');field.remove();flush();assert.deepEqual(values,['beef','']);
  d.querySelector('main').innerHTML='<input id="search">';input(d.getElementById('search'),'cancel');search.cancel();flush();assert.equal(values.length,2);
});
test('search does not steal focus, and composing in another field cancels a pending render',t=>{
  const {d,flush,input,compose,values}=fixture(t),field=d.getElementById('search'),button=d.querySelector('button');
  field.focus();input(field,'牛骨');button.focus();flush();assert.equal(d.activeElement,button);
  input(d.getElementById('search'),'牛');const note=d.getElementById('note');note.focus();compose(note,'compositionstart');flush();
  assert.deepEqual(values,['牛骨']);assert.equal(d.activeElement,note);
});
