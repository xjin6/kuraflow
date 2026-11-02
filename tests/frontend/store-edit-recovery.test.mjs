import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {JSDOM} from 'jsdom';
const bundle=(await build({entryPoints:['src/features/stores/store-ui.js'],bundle:true,write:false,format:'iife',globalName:'StoreModule',logLevel:'silent'})).outputFiles[0].text;
function setup(t,{deferFirst=false}={}){
 const dom=new JSDOM('<div id="overlay-root"></div>',{url:'https://store-edit.test',runScripts:'outside-only',pretendToBeVisual:true});t.after(()=>dom.window.close());const w=dom.window,d=w.document;
 const stores=[{id:'s1',name:'门店一',prefectureCode:'28',municipalityCode:'28201',wardCode:'',addressDetail:'呉服町40',contact:'',phone:''},{id:'s2',name:'门店二',prefectureCode:'28',municipalityCode:'28201',wardCode:'',addressDetail:'呉服町41',contact:'收货人',phone:'09012345678'}];
 let release;const pending=new Promise(resolve=>release=resolve),calls=[];const model={getStore:id=>stores.find(s=>s.id===id),updateStore:async(id,values)=>{calls.push({id,values});if(deferFirst&&calls.length===1)await pending;return {...model.getStore(id),...values};},addStore:async values=>{calls.push({id:'new',values});return {id:'new',...values};}};
 const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 w.eval(bundle);const ui={role:'admin',query:''};const api=w.StoreModule.createStoreUI({model,ui,isCloud:true,canManageAccounts:false,personalAccounts:true,escape:esc,icon:()=>'',button:(label,action,_type,attrs='')=>`<button data-action="${action}" ${attrs}>${label}</button>`,storeAvatar:()=>'',render:()=>{},toast:()=>{},closeOverlay:()=>d.querySelector('#overlay-root').replaceChildren(),modal:(title,body,footer,_id)=>d.querySelector('#overlay-root').innerHTML=`<section class="modal"><form id="store-form"><h1>${title}</h1>${body}${footer}</form></section>`});
 const data=form=>Object.fromEntries(new w.FormData(form));return {api,d,stores,model,calls,release,data};
}
test('an existing imported store can preserve missing contact details during a name edit',async t=>{
 const h=setup(t);h.api.openEdit('s1');const form=h.d.querySelector('form');form.elements.name.value='新店名';
 assert.equal(form.elements.contact.required,false);assert.equal(form.elements.phone.required,false);assert.equal(form.checkValidity(),true);
 await h.api.createStore(form,h.data(form));assert.equal(h.calls.length,1);assert.equal(h.calls[0].values.name,'新店名');assert.equal(h.calls[0].values.contact,'');assert.equal(h.calls[0].values.phone,'');
});
test('new stores and existing nonempty contact fields keep the original required validation',async t=>{
 const h=setup(t);h.api.openCreate();let form=h.d.querySelector('form');assert.equal(form.elements.contact.required,true);assert.equal(form.elements.phone.required,true);
 await assert.rejects(h.api.createStore(form,{name:'新门店',prefectureCode:'28',municipalityCode:'28201',wardCode:'',addressDetail:'呉服町42',contact:'',phone:''}),/完整填写/);assert.equal(h.calls.length,0);
 h.api.openEdit('s2');form=h.d.querySelector('form');assert.equal(form.elements.contact.required,true);assert.equal(form.elements.phone.required,true);
 form.elements.contact.value='';await assert.rejects(h.api.createStore(form,h.data(form)),/完整填写/);assert.equal(h.calls.length,0);
});
test('a slow save cannot close or discard another store edit opened in the meantime',async t=>{
 const h=setup(t,{deferFirst:true});h.api.openEdit('s1');let form=h.d.querySelector('form');form.elements.name.value='门店一保存';const saving=h.api.createStore(form,h.data(form));
 h.api.openEdit('s2');const nextForm=h.d.querySelector('form');nextForm.elements.name.value='门店二草稿';h.release();await saving;
 assert.equal(h.d.querySelector('form'),nextForm);assert.equal(nextForm.elements.name.value,'门店二草稿');
 await h.api.createStore(nextForm,h.data(nextForm));assert.equal(h.calls.length,2);assert.equal(h.calls[1].id,'s2');assert.equal(h.calls[1].values.name,'门店二草稿');
});
