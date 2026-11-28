import {projectRoot,browserSources} from '../../scripts/lib/project-paths.mjs';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {build} from 'esbuild';
import {JSDOM} from 'jsdom';

const bundle=(await build({absWorkingDir:projectRoot,entryPoints:[browserSources['web-push.js']],bundle:true,write:false,format:'iife',globalName:'WebPush',logLevel:'silent'})).outputFiles[0].text;

function fixture(t,{permission='default',userAgent='Mozilla/5.0',standalone=false,existing=null}={}){
  const dom=new JSDOM('<!doctype html><html lang="zh-CN"><body></body></html>',{url:'https://kuraflow.test/?login=store',runScripts:'outside-only'}),{window}=dom;
  Object.defineProperty(window,'isSecureContext',{value:true,configurable:true});
  Object.defineProperty(window.navigator,'userAgent',{value:userAgent,configurable:true});
  Object.defineProperty(window.navigator,'standalone',{value:standalone,configurable:true});
  window.matchMedia=()=>({matches:standalone});
  window.PushManager=class PushManager{};
  const order=[],listeners=new Map(),posts=[];
  let current=existing,permissionValue=permission;
  const subscription=existing||{endpoint:'https://push.example/device',expirationTime:null,toJSON:()=>({endpoint:'https://push.example/device',expirationTime:null,keys:{p256dh:'key',auth:'auth'}}),unsubscribe:async()=>{order.push('browser-unsubscribe');current=null;return true;}};
  const registration={active:{postMessage:value=>posts.push(value)},pushManager:{getSubscription:async()=>current,subscribe:async options=>{order.push('browser-subscribe');assert.equal(options.userVisibleOnly,true);assert.ok(options.applicationServerKey instanceof window.Uint8Array);current=subscription;return subscription;}}};
  Object.defineProperty(window.navigator,'serviceWorker',{configurable:true,value:{register:async()=>{order.push('service-worker');return registration;},ready:Promise.resolve(registration),getRegistration:async()=>registration,addEventListener:(type,listener)=>listeners.set(type,listener)}});
  window.Notification={get permission(){return permissionValue;},requestPermission:()=>{order.push('permission');permissionValue='granted';return Promise.resolve('granted');}};
  window.eval(bundle);t.after(()=>window.close());
  return {window,registration,subscription,order,posts,listeners,setPermission:value=>{permissionValue=value;}};
}

test('permission is requested directly from the click before configuration or service-worker awaits',async t=>{
  const f=fixture(t),calls=[];
  const client=f.window.WebPush.createWebPushClient({locale:()=> 'ja-JP',request:async(path,body)=>{
    calls.push({path,body});f.order.push(path);
    if(path==='/api/push/config')return {configured:true,enabled:true,publicKey:'AQID'};
    return {subscribed:true};
  }});
  assert.deepEqual(f.order,[]);
  await client.subscribe();
  assert.equal(f.order[0],'permission');
  assert.equal(f.order[1],'/api/push/config');
  assert.equal(calls.at(-1).path,'/api/push/subscribe');
  assert.match(calls.at(-1).body.deviceId,/^[a-f0-9-]+$/i);
  assert.deepEqual(calls.at(-1).body.subscription,{endpoint:'https://push.example/device',expirationTime:null,keys:{p256dh:'key',auth:'auth'}});
  assert.equal(calls.at(-1).body.locale,'ja-JP');
  assert.equal(client.getState().subscribed,true);
});

test('refresh never prompts and silently rebinds an already granted subscription with the current locale',async t=>{
  const existing={endpoint:'https://push.example/existing',expirationTime:null,toJSON:()=>({endpoint:'https://push.example/existing',expirationTime:null,keys:{p256dh:'p',auth:'a'}}),unsubscribe:async()=>true};
  const f=fixture(t,{permission:'granted',existing}),calls=[];let locale='en-US';
  const client=f.window.WebPush.createWebPushClient({locale:()=>locale,request:async(path,body)=>{calls.push({path,body});return path==='/api/push/config'?{configured:true,enabled:true,publicKey:'AQID'}:{subscribed:true};}});
  await client.refresh();
  assert.equal(f.order.includes('permission'),false);
  assert.equal(calls.filter(call=>call.path==='/api/push/subscribe').length,1);
  assert.equal(calls.at(-1).body.locale,'en-US');
  await client.rebind();
  assert.equal(calls.filter(call=>call.path==='/api/push/subscribe').length,2);
  locale='vi-VN';f.window.document.dispatchEvent(new f.window.CustomEvent('kuraflow:language-change'));
  await new Promise(resolve=>f.window.setTimeout(resolve,0));
  assert.equal(calls.filter(call=>call.path==='/api/push/subscribe').length,3);
  assert.equal(calls.at(-1).body.locale,'vi-VN');
  client.destroy();
});

test('iPhone outside a Home Screen app explains the prerequisite without asking permission or calling the API',async t=>{
  const f=fixture(t,{userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)',standalone:false}),calls=[];
  const client=f.window.WebPush.createWebPushClient({request:async(...args)=>{calls.push(args);}});
  assert.equal((await client.refresh()).capability,'ios-home-screen-required');
  await assert.rejects(client.subscribe(),/添加到主屏幕/);
  assert.deepEqual(calls,[]);
  assert.equal(f.order.includes('permission'),false);
});

test('unsubscribe removes the server binding and browser subscription, while logout mode tolerates server failure',async t=>{
  const existing={endpoint:'https://push.example/existing',expirationTime:null,toJSON:()=>({endpoint:'https://push.example/existing',expirationTime:null,keys:{p256dh:'p',auth:'a'}}),unsubscribe:async()=>{existing.removed=true;return true;}};
  const f=fixture(t,{permission:'granted',existing}),calls=[];
  const client=f.window.WebPush.createWebPushClient({request:async(path,body)=>{calls.push({path,body});if(path==='/api/push/unsubscribe')throw new Error('offline');return {configured:true,enabled:true,publicKey:'AQID'};}});
  await client.unsubscribe({bestEffort:true});
  assert.equal(existing.removed,true);
  assert.equal(calls.at(-1).path,'/api/push/unsubscribe');
  assert.equal(client.getState().subscribed,false);
});
