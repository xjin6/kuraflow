import {sendNotification} from 'web-push';
import {getPortalFeaturePolicy} from './portal-features.js';

const MAX_ENDPOINT_LENGTH=2048;
const MAX_BATCH=100;
const QUEUE_DELIVERY_PAGE=20;
const STORE_KINDS=new Set(['order_submitted','order_updated','order_cancelled','order_ready','order_delivering','order_delivered','store_reminder']);
const STORE_TITLES={
  'zh-CN':{order_submitted:'订单已提交',order_updated:'订单已修改',order_cancelled:'订单已撤销',order_ready:'订单已完成配货',order_delivering:'订单已开始配送',order_delivered:'订单已送达',store_reminder:'催单已提交'},
  ja:{order_submitted:'注文を受け付けました',order_updated:'注文が更新されました',order_cancelled:'注文がキャンセルされました',order_ready:'商品の準備が完了しました',order_delivering:'配送を開始しました',order_delivered:'配送が完了しました',store_reminder:'確認依頼を送信しました'},
  en:{order_submitted:'Order submitted',order_updated:'Order updated',order_cancelled:'Order cancelled',order_ready:'Order packed',order_delivering:'Delivery started',order_delivered:'Order delivered',store_reminder:'Reminder sent'},
  vi:{order_submitted:'Đã gửi đơn hàng',order_updated:'Đơn hàng đã cập nhật',order_cancelled:'Đơn hàng đã hủy',order_ready:'Đã chuẩn bị xong hàng',order_delivering:'Đã bắt đầu giao hàng',order_delivered:'Đã giao hàng',store_reminder:'Đã gửi nhắc nhở'},
};
const PLATFORM_TITLES={
  '开通中央厨房':'已开通客户','更新客户配置':'客户配置已更新','停用中央厨房':'客户已停用',
  '添加管理员':'已添加管理员','修改管理员':'管理员资料已更新','停用管理员':'管理员已停用',
  '启用管理员':'管理员已启用','删除管理员':'管理员已删除','恢复管理员':'管理员已恢复',
  '重置负责人码':'登录凭据已更新','平台重置管理员密码':'登录凭据已更新',
  '修改自己的登录信息':'个人资料已更新','更新个人头像':'个人头像已更新','更新厨房头像':'客户头像已更新',
  'flow.connection.update':'Flow 连接已更新','flow.feature.enable':'Flow 已启用','flow.feature.disable':'Flow 已停用',
  'ui.multilingual.enable':'多语言已启用','ui.multilingual.disable':'多语言已停用','portal.features.update':'端口功能已更新',
};
const PLATFORM_ACTIONS=Object.keys(PLATFORM_TITLES);
const PLATFORM_LOCALIZED={
  ja:{'开通中央厨房':'顧客を開通しました','更新客户配置':'顧客設定を更新しました','停用中央厨房':'顧客を停止しました','添加管理员':'管理者を追加しました','修改管理员':'管理者情報を更新しました','停用管理员':'管理者を停止しました','启用管理员':'管理者を有効にしました','删除管理员':'管理者を削除しました','恢复管理员':'管理者を復元しました','重置负责人码':'ログイン情報を更新しました','平台重置管理员密码':'ログイン情報を更新しました','修改自己的登录信息':'プロフィールを更新しました','更新个人头像':'プロフィール画像を更新しました','更新厨房头像':'顧客画像を更新しました','flow.connection.update':'Flow 接続を更新しました','flow.feature.enable':'Flow を有効にしました','flow.feature.disable':'Flow を停止しました','ui.multilingual.enable':'多言語を有効にしました','ui.multilingual.disable':'多言語を停止しました','portal.features.update':'ポータル機能を更新しました'},
  en:{'开通中央厨房':'Customer activated','更新客户配置':'Customer settings updated','停用中央厨房':'Customer disabled','添加管理员':'Administrator added','修改管理员':'Administrator updated','停用管理员':'Administrator disabled','启用管理员':'Administrator enabled','删除管理员':'Administrator deleted','恢复管理员':'Administrator restored','重置负责人码':'Login credentials updated','平台重置管理员密码':'Login credentials updated','修改自己的登录信息':'Profile updated','更新个人头像':'Profile photo updated','更新厨房头像':'Customer image updated','flow.connection.update':'Flow connection updated','flow.feature.enable':'Flow enabled','flow.feature.disable':'Flow disabled','ui.multilingual.enable':'Multilingual enabled','ui.multilingual.disable':'Multilingual disabled','portal.features.update':'Portal features updated'},
  vi:{'开通中央厨房':'Đã kích hoạt khách hàng','更新客户配置':'Đã cập nhật cấu hình khách hàng','停用中央厨房':'Đã tắt khách hàng','添加管理员':'Đã thêm quản trị viên','修改管理员':'Đã cập nhật quản trị viên','停用管理员':'Đã tắt quản trị viên','启用管理员':'Đã bật quản trị viên','删除管理员':'Đã xóa quản trị viên','恢复管理员':'Đã khôi phục quản trị viên','重置负责人码':'Đã cập nhật thông tin đăng nhập','平台重置管理员密码':'Đã cập nhật thông tin đăng nhập','修改自己的登录信息':'Đã cập nhật hồ sơ','更新个人头像':'Đã cập nhật ảnh cá nhân','更新厨房头像':'Đã cập nhật ảnh khách hàng','flow.connection.update':'Đã cập nhật kết nối Flow','flow.feature.enable':'Đã bật Flow','flow.feature.disable':'Đã tắt Flow','ui.multilingual.enable':'Đã bật đa ngôn ngữ','ui.multilingual.disable':'Đã tắt đa ngôn ngữ','portal.features.update':'Đã cập nhật tính năng cổng'},
};
const LOCALES=new Set(['zh-CN','ja','en','vi']);
const fail=(message,status=400,code='INVALID_PUSH')=>{throw Object.assign(new Error(message),{status,code});};
const own=(value,key)=>Object.prototype.hasOwnProperty.call(value,key);
const plain=value=>value&&typeof value==='object'&&!Array.isArray(value)&&[Object.prototype,null].includes(Object.getPrototypeOf(value));
const text=(value,max=240)=>String(value??'').replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim().slice(0,max);
const stamp=()=>new Date().toISOString();
const base64url=value=>typeof value==='string'&&/^[A-Za-z0-9_-]+$/.test(value);
const changes=result=>Number(result?.meta?.changes??result?.changes??0);

function configured(env){
  const subject=env.VAPID_SUBJECT||env.PUBLIC_ORIGIN;
  return base64url(env.VAPID_PUBLIC_KEY)&&env.VAPID_PUBLIC_KEY.length>=80&&env.VAPID_PUBLIC_KEY.length<=120
    &&base64url(env.VAPID_PRIVATE_KEY)&&env.VAPID_PRIVATE_KEY.length>=40&&env.VAPID_PRIVATE_KEY.length<=60
    &&typeof subject==='string'&&(subject.startsWith('https://')||/^mailto:[^\s@]+@[^\s@]+$/.test(subject));
}

function endpoint(value){
  if(typeof value!=='string'||value.length<20||value.length>MAX_ENDPOINT_LENGTH)fail('系统通知订阅地址不正确。');
  let url;try{url=new URL(value);}catch{fail('系统通知订阅地址不正确。');}
  if(url.protocol!=='https:'||url.username||url.password||url.port)fail('系统通知订阅地址不正确。');
  const host=url.hostname.toLowerCase();
  const allowed=host==='fcm.googleapis.com'||host==='web.push.apple.com'||host==='updates.push.services.mozilla.com'
    ||host==='push.services.mozilla.com'||host.endsWith('.notify.windows.com');
  if(!allowed)fail('当前浏览器的系统通知服务暂不受支持。',400,'PUSH_SERVICE_UNSUPPORTED');
  return url.href;
}

function subscriptionBody(body){
  if(!plain(body)||Object.keys(body).some(key=>!['subscription','deviceId','locale'].includes(key)))fail('系统通知订阅格式不正确。');
  const value=body.subscription;
  if(!plain(value)||Object.keys(value).some(key=>!['endpoint','expirationTime','keys'].includes(key))||!plain(value.keys)
    ||Object.keys(value.keys).sort().join(',')!=='auth,p256dh')fail('系统通知订阅格式不正确。');
  const normalizedEndpoint=endpoint(value.endpoint);
  if(!base64url(value.keys.p256dh)||value.keys.p256dh.length<80||value.keys.p256dh.length>160
    ||!base64url(value.keys.auth)||value.keys.auth.length<16||value.keys.auth.length>64)fail('系统通知密钥不正确。');
  const expiration=value.expirationTime;
  if(expiration!==null&&expiration!==undefined&&(!Number.isSafeInteger(expiration)||expiration<=Date.now()))fail('系统通知订阅已经过期。');
  if(typeof body.deviceId!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_.:-]{7,127}$/.test(body.deviceId))fail('设备标识不正确。');
  const locale=({'ja-JP':'ja','en-US':'en','vi-VN':'vi'})[body.locale]||body.locale||'zh-CN';
  if(!LOCALES.has(locale))fail('系统通知语言不正确。');
  return {endpoint:normalizedEndpoint,p256dh:value.keys.p256dh,auth:value.keys.auth,expirationTime:expiration??null,deviceId:body.deviceId,locale};
}

function unsubscribeBody(body){
  if(!plain(body)||Object.keys(body).some(key=>!['endpoint','deviceId'].includes(key)))fail('系统通知订阅格式不正确。');
  if(typeof body.deviceId!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_.:-]{7,127}$/.test(body.deviceId))fail('设备标识不正确。');
  return {endpoint:endpoint(body.endpoint),deviceId:body.deviceId};
}

async function digest(value){
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map(byte=>byte.toString(16).padStart(2,'0')).join('');
}

function assertWriteGuard(writeGuard,principal){
  if(!writeGuard||typeof writeGuard.sql!=='string'||!Array.isArray(writeGuard.params)||!base64url(writeGuard.params[0])||writeGuard.params[0].length!==64)fail('登录状态已变更，请重新登录。',401,'UNAUTHORIZED');
  if(!principal||!['platform','admin','store'].includes(principal.role)||typeof principal.userId!=='string')fail('请先登录。',401,'UNAUTHORIZED');
  return writeGuard.params[0];
}

export async function getPushConfig(env,principal){
  const policy=await getPortalFeaturePolicy(env,principal);
  const ready=configured(env);
  return {supported:true,configured:ready,enabled:policy.notificationsEnabled!==false,publicKey:ready?env.VAPID_PUBLIC_KEY:null};
}

export async function subscribePush(env,principal,body,{writeGuard}={}){
  const sessionHash=assertWriteGuard(writeGuard,principal),policy=await getPortalFeaturePolicy(env,principal);
  if(!policy.notificationsEnabled)fail('通知功能尚未开启。',403,'NOTIFICATIONS_DISABLED');
  if(!configured(env))fail('系统通知服务尚未配置。',503,'PUSH_NOT_CONFIGURED');
  const value=subscriptionBody(body),endpointHash=await digest(value.endpoint),now=stamp(),id=crypto.randomUUID(),assertion=crypto.randomUUID();
  const latestDB=env.DB.withSession?env.DB.withSession('first-primary'):env.DB;
  const same=await latestDB.prepare(`SELECT id FROM push_subscriptions
    WHERE endpoint_hash=? AND session_hash=? AND user_id=?`).bind(endpointHash,sessionHash,principal.userId).first();
  if(same){
    const updated=crypto.randomUUID();
    try{
      await latestDB.batch([
        latestDB.prepare(`INSERT INTO push_write_assertions(id,ok) VALUES(?,CASE WHEN (${writeGuard.sql}) THEN 1 ELSE 0 END)`).bind(assertion,...writeGuard.params),
        latestDB.prepare('DELETE FROM push_subscriptions WHERE session_hash=? AND device_id=? AND id<>?').bind(sessionHash,value.deviceId,same.id),
        latestDB.prepare(`UPDATE push_subscriptions SET endpoint=?,p256dh=?,auth=?,expiration_time=?,device_id=?,locale=?,updated_at=?
          WHERE id=? AND endpoint_hash=? AND session_hash=? AND user_id=?`).bind(value.endpoint,value.p256dh,value.auth,value.expirationTime,value.deviceId,value.locale,now,same.id,endpointHash,sessionHash,principal.userId),
        latestDB.prepare('INSERT INTO push_write_assertions(id,ok) VALUES(?,changes())').bind(updated),
        latestDB.prepare('DELETE FROM push_write_assertions WHERE id IN (?,?)').bind(assertion,updated),
      ]);
    }catch(error){
      if(/CHECK constraint|FOREIGN KEY constraint/.test(String(error?.message)))fail('登录状态已变更，请重新登录。',401,'UNAUTHORIZED');
      throw error;
    }
    return {subscribed:true};
  }
  const [tenantLatest,platformLatest]=await Promise.all([
    principal.tenantId?latestDB.prepare('SELECT coalesce(max(id),0) AS id FROM notification_events WHERE tenant_id=?').bind(principal.tenantId).first():{id:0},
    principal.role==='platform'?latestDB.prepare('SELECT coalesce(max(id),0) AS id FROM platform_notification_events').first():{id:0},
  ]);
  try{
    await latestDB.batch([
      latestDB.prepare(`INSERT INTO push_write_assertions(id,ok) VALUES(?,CASE WHEN (${writeGuard.sql}) THEN 1 ELSE 0 END)`).bind(assertion,...writeGuard.params),
      // Reusing a browser endpoint after another login must atomically rebind
      // it to the new authenticated account instead of leaking old notices.
      latestDB.prepare('DELETE FROM push_subscriptions WHERE endpoint_hash=? OR (session_hash=? AND device_id=?)').bind(endpointHash,sessionHash,value.deviceId),
      latestDB.prepare(`INSERT INTO push_subscriptions
        (id,endpoint_hash,endpoint,p256dh,auth,expiration_time,device_id,locale,session_hash,user_id,portal,tenant_id,store_id,account_version,tenant_cursor,platform_start_cursor,platform_cursor,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(id,endpointHash,value.endpoint,value.p256dh,value.auth,value.expirationTime,value.deviceId,value.locale,sessionHash,
          principal.userId,principal.role,principal.tenantId??null,principal.storeId??null,principal.version??0,Number(tenantLatest?.id||0),Number(platformLatest?.id||0),Number(platformLatest?.id||0),now,now),
      latestDB.prepare('DELETE FROM push_write_assertions WHERE id=?').bind(assertion),
    ]);
  }catch(error){
    if(/CHECK constraint|FOREIGN KEY constraint/.test(String(error?.message)))fail('登录状态已变更，请重新登录。',401,'UNAUTHORIZED');
    throw error;
  }
  return {subscribed:true};
}

export async function unsubscribePush(env,principal,body,{writeGuard}={}){
  const sessionHash=assertWriteGuard(writeGuard,principal),value=unsubscribeBody(body),endpointHash=await digest(value.endpoint),assertion=crypto.randomUUID();
  const db=env.DB.withSession?env.DB.withSession('first-primary'):env.DB;
  try{
    const results=await db.batch([
      db.prepare(`INSERT INTO push_write_assertions(id,ok) VALUES(?,CASE WHEN (${writeGuard.sql}) THEN 1 ELSE 0 END)`).bind(assertion,...writeGuard.params),
      db.prepare('DELETE FROM push_subscriptions WHERE endpoint_hash=? AND session_hash=? AND user_id=?').bind(endpointHash,sessionHash,principal.userId),
      db.prepare('DELETE FROM push_write_assertions WHERE id=?').bind(assertion),
    ]);
    return {subscribed:false,removed:changes(results[1])>0};
  }catch(error){
    if(/CHECK constraint|FOREIGN KEY constraint/.test(String(error?.message)))fail('登录状态已变更，请重新登录。',401,'UNAUTHORIZED');
    throw error;
  }
}

function vapid(env){return {subject:env.VAPID_SUBJECT||env.PUBLIC_ORIGIN,publicKey:env.VAPID_PUBLIC_KEY,privateKey:env.VAPID_PRIVATE_KEY};}
function managementUrl(event){return event.target_type==='product'
  ?`/?login=kitchen&page=catalogue&tab=inventory&product=${encodeURIComponent(event.target_id)}`
  :`/?login=kitchen&page=orders&order=${encodeURIComponent(event.target_id)}${event.delivery_date?`&date=${encodeURIComponent(event.delivery_date)}`:''}`;}
function storeUrl(){return '/?login=store&page=my-orders';}
function platformUrl(event){return event?.tenant_id?`/?login=platform&page=stores&tenant=${encodeURIComponent(event.tenant_id)}`:'/?login=platform';}

function adminPayload(event,unreadCount,locale='zh-CN'){
  let body=event.body;
  const language=LOCALES.has(locale)?locale:'zh-CN',store=text(event.order_store_name,80)||({ja:'店舗',en:'Store',vi:'Cửa hàng'}[language]||'门店');
  const titles={
    order_submitted:{'zh-CN':`${store}提交了新订单`,ja:`${store}から新しい注文`,en:`New order from ${store}`,vi:`${store} đã gửi đơn hàng`},
    order_updated:{'zh-CN':'订单已修改',ja:'注文が更新されました',en:'Order updated',vi:'Đơn hàng đã cập nhật'},
    order_cancelled:{'zh-CN':'订单已撤销',ja:'注文がキャンセルされました',en:'Order cancelled',vi:'Đơn hàng đã hủy'},
    order_ready:{'zh-CN':`${store}的订单已完成配货`,ja:`${store}の商品の準備が完了しました`,en:`${store} order packed`,vi:`Đơn của ${store} đã chuẩn bị xong`},
    order_delivering:{'zh-CN':`${store}的订单已开始配送`,ja:`${store}の配送を開始しました`,en:`${store} delivery started`,vi:`Đơn của ${store} đã bắt đầu giao`},
    order_delivered:{'zh-CN':`${store}的订单已送达`,ja:`${store}への配送が完了しました`,en:`${store} order delivered`,vi:`Đơn của ${store} đã giao`},
    store_reminder:{'zh-CN':`${store}催办了订单`,ja:`${store}から確認依頼`,en:`Reminder from ${store}`,vi:`Nhắc nhở từ ${store}`},
  };
  if(event.kind==='packing_shortage'&&typeof body==='string'&&body.startsWith('{'))try{
    const saved=JSON.parse(body),params=saved?.bodyParams;
    if(saved?.format==='packing-shortfall-v1'&&Array.isArray(params)&&params.length===4){
      body=language==='ja'?`${params[0]}：欠品 ${params[1]}、今回配送 ${params[2]} ${params[3]}`
        :language==='en'?`${params[0]}: short ${params[1]}, shipping ${params[2]} ${params[3]}`
          :language==='vi'?`${params[0]}: thiếu ${params[1]}, giao lần này ${params[2]} ${params[3]}`:saved.body;
    }else if(typeof saved?.body==='string')body=saved.body;
  }catch{/* Historical text remains text. */}
  if(event.kind==='packing_shortage')titles[event.kind]={
    'zh-CN':`${store}的配货记录了缺货`,ja:`${store}の欠品を記録しました`,en:`Shortage recorded for ${store}`,vi:`Đã ghi nhận thiếu hàng cho ${store}`,
  };
  if(event.kind==='order_issue')titles[event.kind]={
    'zh-CN':`${store}的订单记录了异常`,ja:`${store}の注文に異常があります`,en:`Order issue recorded for ${store}`,vi:`Đã ghi nhận sự cố đơn hàng của ${store}`,
  };
  if(event.kind==='stock_low'){
    const product=text(event.product_name,80)||text(event.title,80);
    titles[event.kind]={'zh-CN':`${product}库存不足`,ja:`${product}の在庫が不足しています`,en:`Low stock: ${product}`,vi:`Tồn kho thấp: ${product}`};
  }
  if(STORE_KINDS.has(event.kind)){
    const delivery=event.delivery_date||'—';
    body=language==='ja'?`注文 ${event.target_id} · 配送日 ${delivery}`:language==='en'?`Order ${event.target_id} · Delivery ${delivery}`
      :language==='vi'?`Đơn ${event.target_id} · Ngày giao ${delivery}`:`订单 ${event.target_id} · 配送日期 ${delivery}`;
  }
  return {title:text(titles[event.kind]?.[language]||event.title,80)||'倉流',body:text(body),url:managementUrl(event),tag:`tenant:${event.id}`,kind:event.kind,urgency:event.kind==='order_submitted'?'high':'normal',unreadCount,portal:'admin'};
}
function storePayload(event,unreadCount,locale='zh-CN'){
  const language=LOCALES.has(locale)?locale:'zh-CN',labels=STORE_TITLES[language];
  const body=language==='ja'?`注文 ${event.target_id} · 配送日 ${event.delivery_date||'—'}`
    :language==='en'?`Order ${event.target_id} · Delivery ${event.delivery_date||'—'}`
      :language==='vi'?`Đơn ${event.target_id} · Ngày giao ${event.delivery_date||'—'}`:`订单 ${event.target_id} · 配送日期 ${event.delivery_date||'—'}`;
  return {title:labels[event.kind]||({ja:'注文状況が更新されました',en:'Order status updated',vi:'Trạng thái đơn hàng đã cập nhật'}[language]||'订单状态已更新'),body:text(body),url:storeUrl(),tag:`store:${event.id}`,kind:event.kind,urgency:event.kind==='order_submitted'?'high':'normal',unreadCount,portal:'store'};
}
function platformPayload(event,unreadCount,locale='zh-CN'){
  const language=LOCALES.has(locale)?locale:'zh-CN',fallback={ja:'プラットフォーム情報を更新しました',en:'Platform data updated',vi:'Dữ liệu nền tảng đã cập nhật'}[language]||'平台资料已更新';
  const body=event.tenant_id?(language==='ja'?`顧客：${event.tenant_name||event.tenant_id}`:language==='en'?`Customer: ${event.tenant_name||event.tenant_id}`:language==='vi'?`Khách hàng: ${event.tenant_name||event.tenant_id}`:`客户：${event.tenant_name||event.tenant_id}`)
    :({ja:'プラットフォーム従業員',en:'Platform staff',vi:'Nhân viên nền tảng'}[language]||'平台员工');
  return {title:(PLATFORM_LOCALIZED[language]?.[event.action]||PLATFORM_TITLES[event.action]||fallback),body:text(body),url:platformUrl(event),tag:`platform:${event.id}`,kind:'platform_activity',urgency:'normal',unreadCount,portal:'platform'};
}

async function activeTenantSubscriptions(db,tenantId,after='',limit=MAX_BATCH){
  const result=await db.prepare(`SELECT ps.* FROM push_subscriptions ps
    JOIN account_sessions s ON s.hash=ps.session_hash AND s.account_id=ps.user_id AND s.version=ps.account_version AND s.expires>CAST(strftime('%s','now') AS INTEGER)
    JOIN staff_accounts a ON a.id=ps.user_id AND a.version=ps.account_version AND a.status='active' AND a.role=ps.portal
      AND a.tenant_id IS ps.tenant_id AND a.store_id IS ps.store_id
    JOIN organizations o ON o.tenant_id=ps.tenant_id AND o.active=1
      AND (o.expires_on IS NULL OR o.expires_on='' OR o.expires_on>=date('now','+9 hours'))
    LEFT JOIN tenant_portal_features f ON f.tenant_id=ps.tenant_id
    WHERE ps.tenant_id=? AND ps.portal IN ('admin','store') AND ps.id>?
      AND NOT EXISTS(SELECT 1 FROM staff_account_archives x WHERE x.account_id=a.id)
      AND (ps.expiration_time IS NULL OR ps.expiration_time>CAST((julianday('now')-2440587.5)*86400000 AS INTEGER))
      AND ((ps.portal='admin' AND coalesce(f.admin_notifications_enabled,1)=1)
        OR (ps.portal='store' AND coalesce(f.store_notifications_enabled,1)=1
          AND EXISTS(SELECT 1 FROM tenants t,json_each(t.core_json,'$.stores') store
            WHERE t.id=ps.tenant_id AND json_extract(store.value,'$.id')=ps.store_id
              AND coalesce(json_extract(store.value,'$.deletedAt'),'')='')))
    ORDER BY ps.id LIMIT ?`).bind(tenantId,after,limit).all();
  return result.results;
}

async function activePlatformSubscriptions(db,after='',limit=MAX_BATCH){
  const result=await db.prepare(`SELECT ps.* FROM push_subscriptions ps
    JOIN account_sessions s ON s.hash=ps.session_hash AND s.account_id=ps.user_id AND s.version=ps.account_version AND s.expires>CAST(strftime('%s','now') AS INTEGER)
    JOIN staff_accounts a ON a.id=ps.user_id AND a.version=ps.account_version AND a.status='active' AND a.role='platform'
      AND a.tenant_id IS NULL AND a.store_id IS NULL
    WHERE ps.portal='platform' AND ps.tenant_id IS NULL AND ps.store_id IS NULL AND ps.id>?
      AND NOT EXISTS(SELECT 1 FROM staff_account_archives x WHERE x.account_id=a.id)
      AND (ps.expiration_time IS NULL OR ps.expiration_time>CAST((julianday('now')-2440587.5)*86400000 AS INTEGER))
    ORDER BY ps.id LIMIT ?`).bind(after,limit).all();
  return result.results;
}

async function activeTenantSubscription(db,tenantId,id){
  return db.prepare(`SELECT ps.* FROM push_subscriptions ps
    JOIN account_sessions s ON s.hash=ps.session_hash AND s.account_id=ps.user_id AND s.version=ps.account_version AND s.expires>CAST(strftime('%s','now') AS INTEGER)
    JOIN staff_accounts a ON a.id=ps.user_id AND a.version=ps.account_version AND a.status='active' AND a.role=ps.portal
      AND a.tenant_id IS ps.tenant_id AND a.store_id IS ps.store_id
    JOIN organizations o ON o.tenant_id=ps.tenant_id AND o.active=1
      AND (o.expires_on IS NULL OR o.expires_on='' OR o.expires_on>=date('now','+9 hours'))
    LEFT JOIN tenant_portal_features f ON f.tenant_id=ps.tenant_id
    WHERE ps.id=? AND ps.tenant_id=? AND ps.portal IN ('admin','store')
      AND NOT EXISTS(SELECT 1 FROM staff_account_archives x WHERE x.account_id=a.id)
      AND (ps.expiration_time IS NULL OR ps.expiration_time>CAST((julianday('now')-2440587.5)*86400000 AS INTEGER))
      AND ((ps.portal='admin' AND coalesce(f.admin_notifications_enabled,1)=1)
        OR (ps.portal='store' AND coalesce(f.store_notifications_enabled,1)=1
          AND EXISTS(SELECT 1 FROM tenants t,json_each(t.core_json,'$.stores') store
            WHERE t.id=ps.tenant_id AND json_extract(store.value,'$.id')=ps.store_id
              AND coalesce(json_extract(store.value,'$.deletedAt'),'')='')))`).bind(id,tenantId).first();
}

async function activePlatformSubscription(db,id){
  return db.prepare(`SELECT ps.* FROM push_subscriptions ps
    JOIN account_sessions s ON s.hash=ps.session_hash AND s.account_id=ps.user_id AND s.version=ps.account_version AND s.expires>CAST(strftime('%s','now') AS INTEGER)
    JOIN staff_accounts a ON a.id=ps.user_id AND a.version=ps.account_version AND a.status='active' AND a.role='platform'
      AND a.tenant_id IS NULL AND a.store_id IS NULL
    WHERE ps.id=? AND ps.portal='platform' AND ps.tenant_id IS NULL AND ps.store_id IS NULL
      AND NOT EXISTS(SELECT 1 FROM staff_account_archives x WHERE x.account_id=a.id)
      AND (ps.expiration_time IS NULL OR ps.expiration_time>CAST((julianday('now')-2440587.5)*86400000 AS INTEGER))`).bind(id).first();
}

async function pruneExpiredSubscriptions(db){
  await db.prepare(`DELETE FROM push_subscriptions WHERE id IN (
    SELECT ps.id FROM push_subscriptions ps
    WHERE (ps.expiration_time IS NOT NULL AND ps.expiration_time<=CAST((julianday('now')-2440587.5)*86400000 AS INTEGER))
      OR NOT EXISTS(SELECT 1 FROM account_sessions s JOIN staff_accounts a ON a.id=s.account_id
        WHERE s.hash=ps.session_hash AND s.account_id=ps.user_id AND s.version=ps.account_version
          AND s.expires>CAST(strftime('%s','now') AS INTEGER) AND a.version=ps.account_version AND a.status='active'
          AND NOT EXISTS(SELECT 1 FROM staff_account_archives x WHERE x.account_id=a.id))
    LIMIT 100
  )`).run();
}

async function tenantUnreadCount(db,subscription){
  if(subscription.portal==='admin')return Number((await db.prepare(`SELECT count(*) AS n FROM notification_events e WHERE e.tenant_id=? AND e.is_demo=0
    AND NOT EXISTS(SELECT 1 FROM notification_reads r WHERE r.tenant_id=e.tenant_id AND r.event_id=e.id AND r.user_id=?)`).bind(subscription.tenant_id,subscription.user_id).first())?.n||0);
  const kinds=[...STORE_KINDS];
  return Number((await db.prepare(`SELECT count(*) AS n FROM notification_events e WHERE e.tenant_id=? AND e.is_demo=0
    AND e.target_type='order' AND e.kind IN (${kinds.map(()=>'?').join(',')})
    AND EXISTS(SELECT 1 FROM orders o WHERE o.tenant_id=e.tenant_id AND o.id=e.target_id AND o.store_id=? AND (e.order_id IS NULL OR e.order_id=o.id))
    AND NOT EXISTS(SELECT 1 FROM notification_reads r WHERE r.tenant_id=e.tenant_id AND r.event_id=e.id AND r.user_id=?)`).bind(subscription.tenant_id,...kinds,subscription.store_id,subscription.user_id).first())?.n||0);
}

async function platformUnreadCount(db,subscription){
  return Number((await db.prepare(`SELECT count(*) AS n FROM platform_notification_events e JOIN account_audit a ON a.id=e.audit_id
    WHERE a.action IN (${PLATFORM_ACTIONS.map(()=>'?').join(',')})
      AND ((a.tenant_id IS NULL AND a.store_id IS NULL AND a.action NOT LIKE 'flow.%' AND a.action NOT LIKE 'ui.%' AND a.action<>'portal.features.update')
        OR EXISTS(SELECT 1 FROM tenants owned WHERE owned.id=a.tenant_id))
      AND NOT EXISTS(SELECT 1 FROM platform_notification_reads r WHERE r.user_id=? AND r.audit_id=a.id)`).bind(...PLATFORM_ACTIONS,subscription.user_id).first())?.n||0);
}

function retryablePushError(status=null,code='delivery_retry'){return Object.assign(new Error('系统通知稍后重试。'),{code:'PUSH_RETRY',statusCode:status,pushCode:code});}
async function claimDelivery(db,subscriptionId,scope,eventId,{queueRetry=false}={}){
  const now=stamp(),staleBefore=new Date(Date.now()-45000).toISOString();
  const inserted=await db.prepare(`INSERT OR IGNORE INTO push_deliveries(subscription_id,event_scope,event_id,status,attempts,updated_at)
    VALUES(?,?,?,'sending',1,?)`).bind(subscriptionId,scope,eventId,now).run();
  if(changes(inserted)>0)return true;
  const reclaimed=await db.prepare(`UPDATE push_deliveries SET status='sending',attempts=attempts+1,response_status=NULL,updated_at=?
    WHERE subscription_id=? AND event_scope=? AND event_id=? AND attempts<3
      AND (status='failed' OR (status='sending' AND updated_at<=?))`).bind(now,subscriptionId,scope,eventId,staleBefore).run();
  if(changes(reclaimed)>0)return true;
  const current=await db.prepare('SELECT status,attempts FROM push_deliveries WHERE subscription_id=? AND event_scope=? AND event_id=?')
    .bind(subscriptionId,scope,eventId).first();
  if(['delivered','discarded'].includes(current?.status))return false;
  if(queueRetry)throw retryablePushError(null,current?.attempts>=3?'attempts_exhausted':'lease_active');
  return false;
}

async function finishDelivery(db,subscription,scope,eventId,{statusCode,error},outcome){
  const now=stamp();
  if(statusCode===404||statusCode===410){
    await db.prepare('DELETE FROM push_subscriptions WHERE id=?').bind(subscription.id).run();
    return;
  }
  if(outcome==='delivered'){
    await db.batch([
      db.prepare("UPDATE push_deliveries SET status='delivered',response_status=?,updated_at=?,delivered_at=? WHERE subscription_id=? AND event_scope=? AND event_id=?")
        .bind(statusCode||201,now,now,subscription.id,scope,eventId),
      db.prepare('UPDATE push_subscriptions SET last_success_at=?,failure_count=0,updated_at=? WHERE id=?').bind(now,now,subscription.id),
    ]);
    return;
  }
  const status=outcome==='discarded'?'discarded':'failed';
  await db.batch([
    db.prepare('UPDATE push_deliveries SET status=?,response_status=?,updated_at=? WHERE subscription_id=? AND event_scope=? AND event_id=?')
      .bind(status,statusCode||null,now,subscription.id,scope,eventId),
    db.prepare('UPDATE push_subscriptions SET failure_count=failure_count+1,updated_at=? WHERE id=?').bind(now,subscription.id),
  ]);
  console.error(JSON.stringify({event:'web_push_failed',scope,status:statusCode||null,code:error?.code||'delivery_failed'}));
}

async function deliver(env,db,subscription,scope,eventId,payload,send=sendNotification,{queueRetry=false}={}){
  if(!await claimDelivery(db,subscription.id,scope,eventId,{queueRetry}))return false;
  const tries=queueRetry?1:2;
  for(let attempt=1;attempt<=tries;attempt++){
    let statusCode=null;
    try{
      const result=await send({endpoint:subscription.endpoint,expirationTime:subscription.expiration_time,keys:{p256dh:subscription.p256dh,auth:subscription.auth}},JSON.stringify(payload),{
        TTL:payload.kind==='order_submitted'?86400:21600,urgency:payload.urgency==='high'?'high':'normal',contentEncoding:'aes128gcm',timeout:8000,vapidDetails:vapid(env),
      });
      statusCode=Number(result?.statusCode||201);
      if(statusCode<200||statusCode>=300)throw Object.assign(new Error('push_rejected'),{statusCode});
      await finishDelivery(db,subscription,scope,eventId,{statusCode},'delivered');return true;
    }catch(error){
      statusCode=Number(error?.statusCode||error?.status||statusCode)||null;
      const retryable=statusCode===null||statusCode===408||statusCode===429||statusCode>=500;
      if(statusCode===404||statusCode===410){await finishDelivery(db,subscription,scope,eventId,{statusCode,error},'gone');return false;}
      if(attempt<tries&&retryable){
        await db.prepare('UPDATE push_deliveries SET attempts=attempts+1,response_status=?,updated_at=? WHERE subscription_id=? AND event_scope=? AND event_id=?')
          .bind(statusCode,stamp(),subscription.id,scope,eventId).run();
        continue;
      }
      await finishDelivery(db,subscription,scope,eventId,{statusCode,error},retryable?'failed':'discarded');
      if(queueRetry&&retryable)throw retryablePushError(statusCode,error?.code||'delivery_failed');
      return false;
    }
  }
  return false;
}

async function inBatches(items,size,operation){
  let firstFailure;
  for(let offset=0;offset<items.length;offset+=size){
    const results=await Promise.allSettled(items.slice(offset,offset+size).map(operation));
    const failure=results.find(result=>result.status==='rejected');if(failure&&!firstFailure)firstFailure=failure.reason;
  }
  if(firstFailure)throw firstFailure;
}

export async function dispatchCommittedPushes(env,{tenantId,events},{send=sendNotification}={}){
  if(!configured(env)||typeof tenantId!=='string'||!Array.isArray(events)||!events.length)return {attempted:0,delivered:0};
  const keys=[...new Set(events.map(event=>event?.eventKey).filter(value=>typeof value==='string'))];if(!keys.length)return {attempted:0,delivered:0};
  const db=env.DB.withSession?env.DB.withSession('first-primary'):env.DB;
  const eventResult=await db.prepare(`SELECT e.*,o.store_id AS order_store_id,
      coalesce(json_extract(o.data_json,'$.deliveryDate'),json_extract(o.data_json,'$.date')) AS delivery_date,
      coalesce(json_extract(o.data_json,'$.storeName'),(SELECT json_extract(store.value,'$.name') FROM tenants t,json_each(t.core_json,'$.stores') store
        WHERE t.id=e.tenant_id AND json_extract(store.value,'$.id')=o.store_id LIMIT 1),'') AS order_store_name,
      coalesce(json_extract(p.data_json,'$.name'),'') AS product_name
      FROM notification_events e LEFT JOIN orders o ON o.tenant_id=e.tenant_id AND o.id=e.target_id
      LEFT JOIN products p ON p.tenant_id=e.tenant_id AND p.id=e.target_id
      WHERE e.tenant_id=? AND e.is_demo=0 AND e.event_key IN (SELECT value FROM json_each(?)) ORDER BY e.id`).bind(tenantId,JSON.stringify(keys)).all();
  const counts=new Map();let attempted=0,delivered=0,cursor='';
  for(;;){
    const subscriptions=await activeTenantSubscriptions(db,tenantId,cursor),work=[];
    for(const subscription of subscriptions){
      const countKey=[subscription.portal,subscription.user_id,subscription.store_id||''].join(':');
      if(!counts.has(countKey))counts.set(countKey,await tenantUnreadCount(db,subscription));
      for(const event of eventResult.results){
        if(event.id<=subscription.tenant_cursor)continue;
        if(subscription.portal==='store'&&(!STORE_KINDS.has(event.kind)||event.order_store_id!==subscription.store_id))continue;
        const payload=subscription.portal==='store'?storePayload(event,counts.get(countKey),subscription.locale):adminPayload(event,counts.get(countKey),subscription.locale);
        work.push({subscription,event,payload});
      }
    }
    attempted+=work.length;await inBatches(work,4,async item=>{if(await deliver(env,db,item.subscription,'tenant',item.event.id,item.payload,send))delivered++;});
    if(subscriptions.length<MAX_BATCH)break;cursor=subscriptions.at(-1).id;
  }
  return {attempted,delivered};
}

export async function dispatchPlatformPushes(env,{send=sendNotification}={}){
  if(!configured(env))return {attempted:0,delivered:0};
  const db=env.DB.withSession?env.DB.withSession('first-primary'):env.DB,counts=new Map();let attempted=0,delivered=0,cursor='';
  for(;;){
    const subscriptions=await activePlatformSubscriptions(db,cursor),work=[],advances=new Map();
    for(const subscription of subscriptions){
      const result=await db.prepare(`SELECT e.id,a.id AS audit_id,a.action,a.tenant_id,a.store_id,a.created_at,t.name AS tenant_name
      FROM platform_notification_events e JOIN account_audit a ON a.id=e.audit_id LEFT JOIN tenants t ON t.id=a.tenant_id
      LEFT JOIN push_deliveries d ON d.subscription_id=? AND d.event_scope='platform' AND d.event_id=e.id
      WHERE e.id>? AND a.action IN (${PLATFORM_ACTIONS.map(()=>'?').join(',')})
        AND ((a.tenant_id IS NULL AND a.store_id IS NULL AND a.action NOT LIKE 'flow.%' AND a.action NOT LIKE 'ui.%' AND a.action<>'portal.features.update')
          OR EXISTS(SELECT 1 FROM tenants owned WHERE owned.id=a.tenant_id))
        AND d.subscription_id IS NULL
      ORDER BY e.id LIMIT ?`).bind(subscription.id,subscription.platform_cursor,...PLATFORM_ACTIONS,MAX_BATCH).all();
      if(!counts.has(subscription.user_id))counts.set(subscription.user_id,await platformUnreadCount(db,subscription));
      for(const event of result.results)work.push({subscription,event,payload:platformPayload(event,counts.get(subscription.user_id),subscription.locale)});
      if(result.results.length)advances.set(subscription.id,result.results.at(-1).id);
    }
    attempted+=work.length;await inBatches(work,4,async item=>{if(await deliver(env,db,item.subscription,'platform',item.event.id,item.payload,send))delivered++;});
    if(advances.size)await db.batch([...advances].map(([id,eventId])=>db.prepare('UPDATE push_subscriptions SET platform_cursor=max(platform_cursor,?),updated_at=? WHERE id=?').bind(eventId,stamp(),id)));
    if(subscriptions.length<MAX_BATCH)break;cursor=subscriptions.at(-1).id;
  }
  return {attempted,delivered};
}

async function queueMessages(queue,messages){
  if(!messages.length)return;
  if(typeof queue?.sendBatch==='function'&&messages.length>1){
    for(let offset=0;offset<messages.length;offset+=MAX_BATCH)await queue.sendBatch(messages.slice(offset,offset+MAX_BATCH).map(body=>({body,contentType:'json'})));
    return;
  }
  for(const body of messages)await queue.send(body,{contentType:'json'});
}

function eventKeys(events){return [...new Set((events||[]).map(event=>event?.eventKey).filter(value=>typeof value==='string'&&value.length<=500))];}

/** Production uses Queue fan-out; local preview falls back to direct delivery. */
export async function enqueueCommittedPushes(env,metadata,{send=sendNotification}={}){
  const keys=eventKeys(metadata?.events);
  if(!configured(env)||typeof metadata?.tenantId!=='string'||!keys.length)return {queued:0};
  await pruneExpiredSubscriptions(env.DB.withSession?env.DB.withSession('first-primary'):env.DB);
  if(env.PUSH_QUEUE?.send){
    await queueMessages(env.PUSH_QUEUE,keys.map(eventKey=>({type:'tenant-event',tenantId:metadata.tenantId,eventKey,after:''})));
    return {queued:keys.length};
  }
  return dispatchCommittedPushes(env,metadata,{send});
}

export async function enqueuePlatformPushes(env,{send=sendNotification}={}){
  if(!configured(env))return {queued:0};
  await pruneExpiredSubscriptions(env.DB.withSession?env.DB.withSession('first-primary'):env.DB);
  if(env.PUSH_QUEUE?.send){await env.PUSH_QUEUE.send({type:'platform-scan',afterEvent:0},{contentType:'json'});return {queued:1};}
  return dispatchPlatformPushes(env,{send});
}

/** Periodic recovery closes the small DB-commit -> Queue-send failure window. */
export async function enqueuePushRecovery(env){
  if(!configured(env)||!env.PUSH_QUEUE?.send)return {queued:0};
  const db=env.DB.withSession?env.DB.withSession('first-primary'):env.DB;
  await pruneExpiredSubscriptions(db);
  const kinds=[...STORE_KINDS];
  const result=await db.prepare(`SELECT DISTINCT e.id,e.tenant_id,e.event_key FROM notification_events e
    WHERE e.is_demo=0 AND EXISTS(
      SELECT 1 FROM push_subscriptions ps
      JOIN account_sessions s ON s.hash=ps.session_hash AND s.account_id=ps.user_id AND s.version=ps.account_version AND s.expires>CAST(strftime('%s','now') AS INTEGER)
      JOIN staff_accounts a ON a.id=ps.user_id AND a.version=ps.account_version AND a.status='active' AND a.role=ps.portal
        AND a.tenant_id IS ps.tenant_id AND a.store_id IS ps.store_id
      JOIN organizations o ON o.tenant_id=ps.tenant_id AND o.active=1
        AND (o.expires_on IS NULL OR o.expires_on='' OR o.expires_on>=date('now','+9 hours'))
      LEFT JOIN tenant_portal_features f ON f.tenant_id=ps.tenant_id
      WHERE ps.tenant_id=e.tenant_id AND e.id>ps.tenant_cursor
        AND NOT EXISTS(SELECT 1 FROM staff_account_archives x WHERE x.account_id=a.id)
        AND NOT EXISTS(SELECT 1 FROM push_deliveries d WHERE d.subscription_id=ps.id AND d.event_scope='tenant' AND d.event_id=e.id)
        AND ((ps.portal='admin' AND coalesce(f.admin_notifications_enabled,1)=1)
          OR (ps.portal='store' AND coalesce(f.store_notifications_enabled,1)=1 AND e.target_type='order'
            AND e.kind IN (${kinds.map(()=>'?').join(',')})
            AND EXISTS(SELECT 1 FROM orders ord WHERE ord.tenant_id=e.tenant_id AND ord.id=e.target_id AND ord.store_id=ps.store_id
              AND (e.order_id IS NULL OR e.order_id=ord.id))))
    ) ORDER BY e.id LIMIT ?`).bind(...kinds,MAX_BATCH).all();
  const platformPending=await db.prepare(`SELECT 1 AS pending FROM platform_notification_events e JOIN account_audit audit ON audit.id=e.audit_id
    WHERE audit.action IN (${PLATFORM_ACTIONS.map(()=>'?').join(',')}) AND EXISTS(
      SELECT 1 FROM push_subscriptions ps
      JOIN account_sessions s ON s.hash=ps.session_hash AND s.account_id=ps.user_id AND s.version=ps.account_version AND s.expires>CAST(strftime('%s','now') AS INTEGER)
      JOIN staff_accounts staff ON staff.id=ps.user_id AND staff.version=ps.account_version AND staff.status='active' AND staff.role='platform'
      WHERE ps.portal='platform' AND e.id>ps.platform_start_cursor AND e.id>ps.platform_cursor
        AND NOT EXISTS(SELECT 1 FROM staff_account_archives x WHERE x.account_id=staff.id)
        AND NOT EXISTS(SELECT 1 FROM push_deliveries d WHERE d.subscription_id=ps.id AND d.event_scope='platform' AND d.event_id=e.id)
    ) LIMIT 1`).bind(...PLATFORM_ACTIONS).first();
  const messages=result.results.map(row=>({type:'tenant-event',tenantId:row.tenant_id,eventKey:row.event_key,after:''}));
  if(platformPending)messages.push({type:'platform-scan',afterEvent:0});
  await queueMessages(env.PUSH_QUEUE,messages);
  return {queued:messages.length};
}

async function tenantEvent(db,tenantId,eventKey){
  return db.prepare(`SELECT e.*,o.store_id AS order_store_id,
    coalesce(json_extract(o.data_json,'$.deliveryDate'),json_extract(o.data_json,'$.date')) AS delivery_date,
    coalesce(json_extract(o.data_json,'$.storeName'),(SELECT json_extract(store.value,'$.name') FROM tenants t,json_each(t.core_json,'$.stores') store
      WHERE t.id=e.tenant_id AND json_extract(store.value,'$.id')=o.store_id LIMIT 1),'') AS order_store_name,
    coalesce(json_extract(p.data_json,'$.name'),'') AS product_name
    FROM notification_events e LEFT JOIN orders o ON o.tenant_id=e.tenant_id AND o.id=e.target_id
    LEFT JOIN products p ON p.tenant_id=e.tenant_id AND p.id=e.target_id
    WHERE e.tenant_id=? AND e.is_demo=0 AND e.event_key=?`).bind(tenantId,eventKey).first();
}

async function fanoutTenantEventPage(env,{tenantId,eventKey,after=''}){
  const db=env.DB.withSession?env.DB.withSession('first-primary'):env.DB;
  const [event,subscriptions]=await Promise.all([tenantEvent(db,tenantId,eventKey),activeTenantSubscriptions(db,tenantId,after,QUEUE_DELIVERY_PAGE)]);
  if(!event)return {queued:0,next:null};
  const messages=[];
  for(const subscription of subscriptions){
    if(event.id<=subscription.tenant_cursor)continue;
    if(subscription.portal==='store'&&(!STORE_KINDS.has(event.kind)||event.order_store_id!==subscription.store_id))continue;
    messages.push({type:'tenant-delivery',tenantId,eventKey,subscriptionId:subscription.id});
  }
  const next=subscriptions.length===QUEUE_DELIVERY_PAGE?subscriptions.at(-1).id:null;
  if(next)messages.push({type:'tenant-event',tenantId,eventKey,after:next});
  await queueMessages(env.PUSH_QUEUE,messages);
  return {queued:messages.length-(next?1:0),next};
}

async function dispatchTenantDelivery(env,{tenantId,eventKey,subscriptionId},{send=sendNotification}={}){
  const db=env.DB.withSession?env.DB.withSession('first-primary'):env.DB;
  const [event,subscription]=await Promise.all([tenantEvent(db,tenantId,eventKey),activeTenantSubscription(db,tenantId,subscriptionId)]);
  if(!event||!subscription||event.id<=subscription.tenant_cursor)return {attempted:0,delivered:0};
  if(subscription.portal==='store'&&(!STORE_KINDS.has(event.kind)||event.order_store_id!==subscription.store_id))return {attempted:0,delivered:0};
  const unread=await tenantUnreadCount(db,subscription);
  const payload=subscription.portal==='store'?storePayload(event,unread,subscription.locale):adminPayload(event,unread,subscription.locale);
  const delivered=await deliver(env,db,subscription,'tenant',event.id,payload,send,{queueRetry:true});
  return {attempted:1,delivered:delivered?1:0};
}

async function platformEvent(db,eventId){
  return db.prepare(`SELECT e.id,a.id AS audit_id,a.action,a.tenant_id,a.store_id,a.created_at,t.name AS tenant_name
    FROM platform_notification_events e JOIN account_audit a ON a.id=e.audit_id LEFT JOIN tenants t ON t.id=a.tenant_id
    WHERE e.id=? AND a.action IN (${PLATFORM_ACTIONS.map(()=>'?').join(',')})
      AND ((a.tenant_id IS NULL AND a.store_id IS NULL AND a.action NOT LIKE 'flow.%' AND a.action NOT LIKE 'ui.%' AND a.action<>'portal.features.update')
        OR EXISTS(SELECT 1 FROM tenants owned WHERE owned.id=a.tenant_id))`).bind(eventId,...PLATFORM_ACTIONS).first();
}

async function fanoutPlatformEventPage(env,{eventId,after=''}){
  const db=env.DB.withSession?env.DB.withSession('first-primary'):env.DB;
  const [event,subscriptions]=await Promise.all([platformEvent(db,eventId),activePlatformSubscriptions(db,after,QUEUE_DELIVERY_PAGE)]);
  if(!event)return {queued:0,next:null};
  const messages=[];
  for(const subscription of subscriptions){
    if(event.id<=subscription.platform_start_cursor)continue;
    messages.push({type:'platform-delivery',eventId,subscriptionId:subscription.id});
  }
  const next=subscriptions.length===QUEUE_DELIVERY_PAGE?subscriptions.at(-1).id:null;
  if(next)messages.push({type:'platform-event',eventId,after:next});
  // Delivery jobs and the continuation are durably enqueued before the scan
  // cursor moves. A crash before this update only produces harmless duplicates.
  await queueMessages(env.PUSH_QUEUE,messages);
  if(subscriptions.length)await db.prepare(`UPDATE push_subscriptions SET platform_cursor=max(platform_cursor,?),updated_at=?
    WHERE id IN (SELECT value FROM json_each(?))`).bind(event.id,stamp(),JSON.stringify(subscriptions.map(row=>row.id))).run();
  return {queued:messages.length-(next?1:0),next};
}

async function dispatchPlatformDelivery(env,{eventId,subscriptionId},{send=sendNotification}={}){
  const db=env.DB.withSession?env.DB.withSession('first-primary'):env.DB;
  const [event,subscription]=await Promise.all([platformEvent(db,eventId),activePlatformSubscription(db,subscriptionId)]);
  if(!event||!subscription||event.id<=subscription.platform_start_cursor)return {attempted:0,delivered:0};
  const unread=await platformUnreadCount(db,subscription),payload=platformPayload(event,unread,subscription.locale);
  const delivered=await deliver(env,db,subscription,'platform',event.id,payload,send,{queueRetry:true});
  return {attempted:1,delivered:delivered?1:0};
}

async function scanPlatformEvents(env,afterEvent=0){
  const db=env.DB.withSession?env.DB.withSession('first-primary'):env.DB;
  const result=await db.prepare(`SELECT e.id FROM platform_notification_events e JOIN account_audit a ON a.id=e.audit_id
    WHERE e.id>? AND a.action IN (${PLATFORM_ACTIONS.map(()=>'?').join(',')})
      AND ((a.tenant_id IS NULL AND a.store_id IS NULL AND a.action NOT LIKE 'flow.%' AND a.action NOT LIKE 'ui.%' AND a.action<>'portal.features.update')
        OR EXISTS(SELECT 1 FROM tenants owned WHERE owned.id=a.tenant_id))
      AND EXISTS(SELECT 1 FROM push_subscriptions ps
        JOIN account_sessions s ON s.hash=ps.session_hash AND s.account_id=ps.user_id AND s.version=ps.account_version AND s.expires>CAST(strftime('%s','now') AS INTEGER)
        JOIN staff_accounts staff ON staff.id=ps.user_id AND staff.version=ps.account_version AND staff.status='active' AND staff.role='platform'
        WHERE ps.portal='platform' AND e.id>ps.platform_start_cursor AND e.id>ps.platform_cursor
          AND NOT EXISTS(SELECT 1 FROM staff_account_archives x WHERE x.account_id=staff.id)
          AND NOT EXISTS(SELECT 1 FROM push_deliveries d WHERE d.subscription_id=ps.id AND d.event_scope='platform' AND d.event_id=e.id))
    ORDER BY e.id LIMIT ?`).bind(afterEvent,...PLATFORM_ACTIONS,MAX_BATCH).all();
  const messages=result.results.map(row=>({type:'platform-event',eventId:row.id,after:''}));
  if(result.results.length===MAX_BATCH)messages.push({type:'platform-scan',afterEvent:result.results.at(-1).id});
  await queueMessages(env.PUSH_QUEUE,messages);
  return {queued:result.results.length};
}

function queueCursor(value){return value===''||typeof value==='string'&&/^[a-f0-9-]{36}$/.test(value);}
async function processQueueMessage(env,body,{send=sendNotification}={}){
  if(!plain(body)||typeof body.type!=='string')fail('推送队列消息格式不正确。');
  await pruneExpiredSubscriptions(env.DB.withSession?env.DB.withSession('first-primary'):env.DB);
  if(body.type==='tenant-event'){
    if(Object.keys(body).sort().join(',')!=='after,eventKey,tenantId,type'||typeof body.tenantId!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/.test(body.tenantId)
      ||typeof body.eventKey!=='string'||!body.eventKey||body.eventKey.length>500||!queueCursor(body.after))fail('推送队列消息格式不正确。');
    return fanoutTenantEventPage(env,body);
  }
  if(body.type==='tenant-delivery'){
    if(Object.keys(body).sort().join(',')!=='eventKey,subscriptionId,tenantId,type'||typeof body.tenantId!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/.test(body.tenantId)
      ||typeof body.eventKey!=='string'||!body.eventKey||body.eventKey.length>500||!queueCursor(body.subscriptionId))fail('推送队列消息格式不正确。');
    return dispatchTenantDelivery(env,body,{send});
  }
  if(body.type==='platform-event'){
    if(Object.keys(body).sort().join(',')!=='after,eventId,type'||!Number.isSafeInteger(body.eventId)||body.eventId<1||!queueCursor(body.after))fail('推送队列消息格式不正确。');
    return fanoutPlatformEventPage(env,body);
  }
  if(body.type==='platform-delivery'){
    if(Object.keys(body).sort().join(',')!=='eventId,subscriptionId,type'||!Number.isSafeInteger(body.eventId)||body.eventId<1||!queueCursor(body.subscriptionId))fail('推送队列消息格式不正确。');
    return dispatchPlatformDelivery(env,body,{send});
  }
  if(body.type==='platform-scan'){
    if(Object.keys(body).sort().join(',')!=='afterEvent,type'||!Number.isSafeInteger(body.afterEvent)||body.afterEvent<0)fail('推送队列消息格式不正确。');
    return scanPlatformEvents(env,body.afterEvent);
  }
  fail('推送队列消息格式不正确。');
}

export async function handlePushQueue(batch,env,{send=sendNotification}={}){
  for(const message of batch.messages){
    try{await processQueueMessage(env,message.body,{send});message.ack?.();}
    catch(error){console.error(JSON.stringify({event:'web_push_queue_failed',code:error?.code||'queue_failed'}));message.retry?.({delaySeconds:30});}
  }
}

export const pushInternals={subscriptionBody,unsubscribeBody,endpoint,adminPayload,storePayload,platformPayload,configured,processQueueMessage};
