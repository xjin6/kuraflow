const SERVICE_WORKER_URL='/service-worker.js';
const DEVICE_KEY='kuraflow-push-device-id';

function isAppleMobile(){
  const agent=String(navigator.userAgent||'');
  return /iPad|iPhone|iPod/.test(agent)||(navigator.platform==='MacIntel'&&Number(navigator.maxTouchPoints)>1);
}

function isStandalone(){
  return navigator.standalone===true||globalThis.matchMedia?.('(display-mode: standalone)')?.matches===true;
}

function capability(){
  if(isAppleMobile()&&!isStandalone())return 'ios-home-screen-required';
  if(!globalThis.isSecureContext||!('serviceWorker' in navigator)||!('PushManager' in globalThis)||!('Notification' in globalThis))return 'unsupported';
  return 'available';
}

function deviceId(){
  let value='';
  try{value=localStorage.getItem(DEVICE_KEY)||'';}catch{/* A session-only id still safely scopes this page. */}
  if(!/^[a-f0-9-]{20,64}$/i.test(value)){
    value=crypto.randomUUID();
    try{localStorage.setItem(DEVICE_KEY,value);}catch{/* Keep the generated id in memory. */}
  }
  return value;
}

function applicationServerKey(value){
  const text=String(value||'').replace(/-/g,'+').replace(/_/g,'/');
  const padded=text+'='.repeat((4-text.length%4)%4),decoded=atob(padded),bytes=new Uint8Array(decoded.length);
  for(let index=0;index<decoded.length;index++)bytes[index]=decoded.charCodeAt(index);
  return bytes;
}

export async function registerKuraFlowServiceWorker(){
  if(!('serviceWorker' in navigator)||!globalThis.isSecureContext)return null;
  return navigator.serviceWorker.register(SERVICE_WORKER_URL,{scope:'/',updateViaCache:'none'});
}

export function createWebPushClient({request,enabled=()=>true,onPush=()=>{},locale=()=>document.documentElement.lang||'zh-CN'}={}){
  let state={capability:capability(),loading:false,configured:false,enabled:false,subscribed:false,permission:globalThis.Notification?.permission||'default',error:''};
  let registration=null,subscription=null,refreshFlight=null,syncedEndpoint='',syncedLocale='';
  let id='';const currentDeviceId=()=>id||=deviceId(),listeners=new AbortController();
  const snapshot=()=>({...state});
  const update=changes=>(state={...state,...changes},snapshot());

  async function serviceWorker(){
    registration||=await registerKuraFlowServiceWorker();
    if(!registration)return null;
    if(!registration.active&&navigator.serviceWorker.ready)registration=await navigator.serviceWorker.ready;
    return registration;
  }

  async function postSubscription(path,current){
    const body=path.endsWith('/subscribe')
      ?{subscription:current.toJSON(),deviceId:currentDeviceId(),locale:locale()}
      :{endpoint:current.endpoint,deviceId:currentDeviceId()};
    return request(path,body);
  }

  async function refresh({sync=true}={}){
    if(refreshFlight)return refreshFlight;
    const support=capability();
    if(support!=='available')return update({capability:support,loading:false,configured:false,enabled:false,subscribed:false,permission:globalThis.Notification?.permission||'default',error:''});
    update({capability:support,loading:true,error:''});
    refreshFlight=(async()=>{
      try{
        const [config,worker]=await Promise.all([request('/api/push/config'),serviceWorker()]);
        subscription=await worker?.pushManager?.getSubscription()||null;
        const permission=Notification.permission;
        const activeLocale=locale();
        if(sync&&enabled()&&config.enabled===true&&config.configured===true&&permission==='granted'&&subscription&&(syncedEndpoint!==subscription.endpoint||syncedLocale!==activeLocale)){
          await postSubscription('/api/push/subscribe',subscription);
          syncedEndpoint=subscription.endpoint;
          syncedLocale=activeLocale;
        }
        return update({capability:support,loading:false,configured:config.configured===true,enabled:enabled()&&config.enabled===true,subscribed:Boolean(subscription&&permission==='granted'),permission,error:''});
      }catch(error){
        return update({loading:false,subscribed:Boolean(subscription&&Notification.permission==='granted'),permission:Notification.permission,error:error?.message||'系统通知状态读取失败，请重试。'});
      }finally{refreshFlight=null;}
    })();
    return refreshFlight;
  }

  async function subscribe(){
    if(!enabled())throw new Error('通知功能尚未开启。');
    const support=capability();
    if(support==='ios-home-screen-required')throw new Error('iPhone 上请先将倉流添加到主屏幕，再从主屏幕打开并开启通知。');
    if(support!=='available')throw new Error('此浏览器暂不支持系统通知。');
    update({loading:true,error:''});
    try{
      let permission=Notification.permission;
      // Safari requires requestPermission to run directly in the click's user
      // activation. Do not put a network or service-worker await before it.
      const permissionRequest=permission==='default'?Notification.requestPermission():Promise.resolve(permission);
      permission=await permissionRequest;
      if(permission!=='granted')throw new Error(permission==='denied'?'系统通知已被浏览器关闭，请在系统设置中允许。':'需要允许通知后才能接收系统提醒。');
      const config=await request('/api/push/config');
      if(config.enabled!==true)throw new Error('通知功能尚未开启。');
      if(config.configured!==true||!config.publicKey)throw new Error('系统通知尚未配置，请联系平台。');
      const worker=await serviceWorker();
      if(!worker?.pushManager)throw new Error('此浏览器暂不支持系统通知。');
      subscription=await worker.pushManager.getSubscription();
      let created=false;
      if(!subscription){subscription=await worker.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:applicationServerKey(config.publicKey)});created=true;}
      try{await postSubscription('/api/push/subscribe',subscription);}catch(error){if(created)await subscription.unsubscribe().catch(()=>{});subscription=null;throw error;}
      syncedEndpoint=subscription.endpoint;
      syncedLocale=locale();
      return update({capability:support,loading:false,configured:true,enabled:true,subscribed:true,permission,error:''});
    }catch(error){
      update({loading:false,subscribed:Boolean(subscription&&Notification.permission==='granted'),permission:Notification.permission,error:error?.message||'系统通知开启失败，请重试。'});
      throw error;
    }
  }

  async function unsubscribe({bestEffort=false}={}){
    if(capability()!=='available'){update({subscribed:false,loading:false});return false;}
    update({loading:true,error:''});
    let failure=null;
    try{
      const worker=await serviceWorker();
      subscription=await worker?.pushManager?.getSubscription()||subscription;
      if(subscription){
        try{await postSubscription('/api/push/unsubscribe',subscription);}catch(error){failure=error;}
        try{await subscription.unsubscribe();}catch(error){failure||=error;}
      }
      subscription=null;syncedEndpoint='';syncedLocale='';await setBadge(0);
      update({loading:false,subscribed:false,permission:Notification.permission,error:failure&&!bestEffort?(failure.message||'系统通知关闭失败，请重试。'):''});
      if(failure&&!bestEffort)throw failure;
      return true;
    }catch(error){
      update({loading:false,error:bestEffort?'':(error?.message||'系统通知关闭失败，请重试。')});
      if(!bestEffort)throw error;
      return false;
    }
  }

  async function setBadge(value){
    const count=Math.max(0,Math.floor(Number(value)||0));
    try{if(count&&navigator.setAppBadge)await navigator.setAppBadge(count);else if(!count&&navigator.clearAppBadge)await navigator.clearAppBadge();}catch{/* Badging is optional. */}
    try{const worker=registration||await navigator.serviceWorker?.getRegistration?.('/');worker?.active?.postMessage({type:'KURAFLOW_BADGE',unreadCount:count});}catch{/* The page badge remains best effort. */}
  }

  navigator.serviceWorker?.addEventListener?.('message',event=>{
    if(event.data?.type!=='KURAFLOW_PUSH_RECEIVED')return;
    if(Number.isFinite(Number(event.data.unreadCount)))void setBadge(event.data.unreadCount);
    onPush(event.data);
  });
  document.addEventListener('kuraflow:language-change',()=>{
    syncedLocale='';
    if(subscription&&Notification.permission==='granted')void (async()=>{await refresh({sync:true});if(subscription&&syncedLocale!==locale()){syncedEndpoint='';await refresh({sync:true});}})();
  },{signal:listeners.signal});

  function rebind(){syncedEndpoint='';syncedLocale='';return refresh({sync:true});}

  return {getState:snapshot,refresh,rebind,subscribe,unsubscribe,setBadge,destroy:()=>{refreshFlight=null;listeners.abort();}};
}
