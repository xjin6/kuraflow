import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import {projectRoot,browserSources} from '../../scripts/lib/project-paths.mjs';

const source=await fs.readFile(new URL('../../'+browserSources['service-worker.js'],import.meta.url),'utf8');

function fixture(){
  const handlers=new Map(),shown=[],messages=[],opened=[],badge=[];
  const storeClient={url:'https://kuraflow.test/?view=client&page=products',navigate:async url=>{storeClient.navigated=url;return storeClient;},focus:async()=>{storeClient.focused=true;return storeClient;},postMessage:value=>messages.push(value)};
  const kitchenClient={url:'https://kuraflow.test/?page=overview',navigate:async url=>{kitchenClient.navigated=url;return kitchenClient;},focus:async()=>{kitchenClient.focused=true;return kitchenClient;},postMessage:value=>messages.push(value)};
  const self={location:{origin:'https://kuraflow.test'},navigator:{setAppBadge:async value=>badge.push(value),clearAppBadge:async()=>badge.push(0)},registration:{showNotification:async(...args)=>shown.push(args)},clients:{claim:async()=>{},matchAll:async()=>[kitchenClient,storeClient],openWindow:async url=>{opened.push(url);}},skipWaiting:async()=>{},addEventListener:(type,handler)=>handlers.set(type,handler)};
  vm.runInNewContext(source,{self,URL,Promise,Number,String,Math,RegExp,Set,console});
  const dispatch=async(type,data)=>{let promise=Promise.resolve();const event={...data,waitUntil:value=>{promise=Promise.resolve(value);}};handlers.get(type)(event);await promise;};
  return {dispatch,shown,messages,opened,badge,storeClient,kitchenClient};
}

test('push displays a branded store notification, updates the badge and reports the count to open pages',async()=>{
  const f=fixture();
  await f.dispatch('push',{data:{json:()=>({title:'新订单',body:'亜米麻辣湯提交了订单',url:'/?view=client&page=my-orders',tag:'order-1',unreadCount:3})}});
  assert.equal(f.shown.length,1);
  assert.equal(f.shown[0][0],'新订单');
  assert.equal(f.shown[0][1].icon,'/public/brand/kuraflow-orange-192.png');
  assert.equal(f.shown[0][1].data.url,'/?view=client&page=my-orders');
  assert.deepEqual(f.badge,[3]);
  assert.equal(JSON.stringify(f.messages),JSON.stringify([{type:'KURAFLOW_PUSH_RECEIVED',unreadCount:3}]));
});

test('cross-origin notification links and assets are rejected',async()=>{
  const f=fixture();
  await f.dispatch('push',{data:{json:()=>({title:'\u0000Alert',url:'https://evil.example/steal',icon:'https://evil.example/icon.png',badge:'javascript:alert(1)'})}});
  assert.equal(f.shown[0][0],'Alert');
  assert.equal(f.shown[0][1].data.url,'/');
  assert.equal(f.shown[0][1].icon,'/public/brand/kuraflow-blue-192.png');
  assert.equal(f.shown[0][1].badge,'/public/brand/kuraflow-blue-32.png');
});

test('notification click focuses and navigates only the matching portal client',async()=>{
  const f=fixture(),notification={data:{url:'/?view=client&page=my-orders'},close(){this.closed=true;}};
  await f.dispatch('notificationclick',{notification});
  assert.equal(notification.closed,true);
  assert.equal(f.storeClient.navigated,'/?view=client&page=my-orders');
  assert.equal(f.storeClient.focused,true);
  assert.equal(f.kitchenClient.focused,undefined);
  assert.deepEqual(f.opened,[]);
});
