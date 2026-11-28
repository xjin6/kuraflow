const text=(value,limit)=>String(value||'').replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,limit);

function safePath(value){
  try{
    const url=new URL(String(value||'/'),self.location.origin);
    if(url.origin!==self.location.origin||!['http:','https:'].includes(url.protocol))return '/';
    return url.pathname+url.search+url.hash;
  }catch{return '/';}
}

function safeAsset(value,fallback){
  const path=safePath(value||fallback);
  return /^\/public\/brand\/kuraflow-(?:purple|blue|orange)-(?:32|192|512)\.png$/.test(path)?path:fallback;
}

function portalFrom(value){
  const url=new URL(safePath(value),self.location.origin),login=url.searchParams.get('login');
  if(login==='platform')return 'platform';
  if(login==='store'||url.searchParams.get('view')==='client'||['products','my-orders','my-statements'].includes(url.searchParams.get('page')))return 'store';
  return 'kitchen';
}

async function updateBadge(value){
  const count=Math.max(0,Math.min(9999,Math.floor(Number(value)||0)));
  try{if(count&&self.navigator?.setAppBadge)await self.navigator.setAppBadge(count);else if(!count&&self.navigator?.clearAppBadge)await self.navigator.clearAppBadge();}catch{/* Badge support is optional. */}
}

self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));

self.addEventListener('message',event=>{
  if(event.data?.type==='KURAFLOW_BADGE')event.waitUntil?.(updateBadge(event.data.unreadCount));
});

self.addEventListener('push',event=>{
  event.waitUntil((async()=>{
    let payload={};
    try{payload=event.data?.json?.()||{};}catch{/* Invalid payloads use the safe fallback notice. */}
    const url=safePath(payload.url),portal=portalFrom(url),color={platform:'purple',store:'orange',kitchen:'blue'}[portal];
    const hasUnreadCount=payload.unreadCount!==null&&payload.unreadCount!==''&&Number.isFinite(Number(payload.unreadCount));
    const unreadCount=hasUnreadCount?Math.max(0,Math.min(9999,Math.floor(Number(payload.unreadCount)))):null;
    const work=[
      self.registration.showNotification(text(payload.title,80)||'倉流',{
        body:text(payload.body,360),
        tag:text(payload.tag,120)||undefined,
        icon:safeAsset(payload.icon,`/public/brand/kuraflow-${color}-192.png`),
        badge:safeAsset(payload.badge,`/public/brand/kuraflow-${color}-32.png`),
        data:{url},
      }),
      self.clients.matchAll({type:'window',includeUncontrolled:true}).then(clients=>Promise.all(clients
        .filter(client=>portalFrom(client.url)===portal)
        .map(client=>client.postMessage({type:'KURAFLOW_PUSH_RECEIVED',...(hasUnreadCount?{unreadCount}:{})})))),
    ];
    if(hasUnreadCount)work.push(updateBadge(unreadCount));
    await Promise.all(work);
  })());
});

self.addEventListener('notificationclick',event=>{
  event.notification.close();
  event.waitUntil((async()=>{
    const target=safePath(event.notification.data?.url),portal=portalFrom(target);
    const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});
    const existing=windows.find(client=>portalFrom(client.url)===portal);
    if(existing){
      try{if('navigate' in existing&&safePath(existing.url)!==target)await existing.navigate(target);return await existing.focus();}
      catch{/* A closed/stale client falls through to a fresh window. */}
    }
    return self.clients.openWindow(target);
  })());
});
