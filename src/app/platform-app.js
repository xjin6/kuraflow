import {t, tx, ta, setI18nText, languagePicker, translatedError, refreshLanguagePolicy, getLocale} from "../i18n/index.js";
import {sidebarBrandMarkup} from '../ui/sidebar-brand.js';
import {topbarTools,notificationTool} from '../ui/topbar-tools.js';
import {createFlowUI} from '../features/flow/flow-ui.js';
import {createNotificationsUI} from '../features/notifications/notifications-ui.js';
import {createWebPushClient} from '../features/notifications/web-push.js';
import {createAccountsUI} from '../features/accounts/accounts-ui.js';
import {setPortalIcon} from '../ui/portal-icon.js';
import {initSelectControls} from '../ui/ui-controls.js';
import {createSearchInput} from '../ui/search-input.js';
import {syncMobileShell} from '../ui/mobile-shell.js';
const app=document.getElementById('app'),overlay=document.getElementById('overlay-root');
const principal=window.__KURAFLOW_ACCOUNT_PRINCIPAL__;
let flowUI=null,platformNotifications=null,portalFeatures=window.__KURAFLOW_UI_FEATURES__||{};
const notificationsAllowed=()=>portalFeatures.notificationsEnabled!==false;
const webPush=createWebPushClient({request,enabled:notificationsAllowed,locale:getLocale,onPush:()=>platformNotifications?.refresh({force:true})});
// Existing permission/subscription can be rebound silently after login; this
// path never calls Notification.requestPermission().
void webPush.refresh({sync:true});
setPortalIcon('platform');
const initialParams=new URLSearchParams(location.search);
const recoveredDraft=initialParams.get('mode')==='create'?Object.fromEntries(initialParams):null;
if(recoveredDraft)history.replaceState(null,'','/?login=platform');
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const icons={edit:'<path d="m16 3 5 5M4 20l4-1L21 6a2 2 0 0 0-3-3L5 16z"/>',refresh:'<path d="M20 7v5h-5M4 17v-5h5"/><path d="M6.1 7a7 7 0 0 1 11.6-1L20 9M4 15l2.3 3A7 7 0 0 0 18 17"/>',menu:'<path d="M4 6h16M4 12h16M4 18h16"/>',box:'<path d="m3 7 9-5 9 5-9 5zM3 7v10l9 5 9-5V7M12 12v10"/>',store:'<path d="M3 9h18l-2-6H5zM5 9v12h14V9M9 21v-6h6v6"/>',copy:'<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>',plus:'<path d="M12 5v14M5 12h14"/>',arrow:'<path d="M5 12h14m-5-5 5 5-5 5"/>',search:'<circle cx="10.5" cy="10.5" r="7"/><path d="m16 16 5 5"/>',close:'<path d="m6 6 12 12M18 6 6 18"/>',clipboard:'<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 2h6v4H9zM9 12h6M9 16h6"/>'};
const icon=name=>`<span class="icon"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${(icons[name] || icons.store)}</svg></span>`;
const button=(label,action,type='secondary',extra='',ico='')=>`<button class="btn btn-${type}" data-action="${action}" ${extra}>${(ico ? icon(ico) : '')}${label}</button>`;
async function request(path,body){const r=await fetch(path,{credentials:'same-origin',cache:'no-store',...(body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})});const result=await r.json();if(!r.ok){if(r.status===401)location.href='/?login=platform';const error=new Error(result.error||'操作未完成。');error.status=r.status;throw error;}return result;}
function profilePortrait() {
 const url=typeof principal.avatarUrl==='string'&&principal.avatarUrl.startsWith('/api/account-avatar?')?principal.avatarUrl:'';
 return url?`<img src="${esc(url)}" ${ta("alt", "个人头像")}>`:esc((principal.displayName||'平').slice(0,1));
}
function syncPlatformProfile({account}={}) {
 if(account?.id===principal.userId){Object.assign(principal,{avatarUrl:account.avatarUrl??null,avatarVersion:account.avatarVersion||0});if(account.name)principal.displayName=account.name;}
 document.querySelectorAll('[data-platform-person-avatar]').forEach(node=>node.innerHTML=profilePortrait());
}
let lastFocus=null;
function closeOverlay(){accounts.onOverlayClose?.();overlay.innerHTML='';lastFocus?.focus?.();}
function modal(title,body,footer='',formId=''){accounts.onOverlayClose?.();lastFocus=document.activeElement;overlay.innerHTML=`<div class="modal-overlay" data-action="platform-overlay"><section class="modal ${formId==='accounts-flow-form'?'accounts-flow-modal':''}" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div class="modal-header"><h2 id="modal-title">${title}</h2><button class="icon-button" data-action="close" ${ta("aria-label", "关闭弹窗")}>${icon('close')}</button></div>${(formId ? `<form id="${formId}" method="post">` : '')}<div class="modal-body">${body}</div><div class="modal-footer">${footer}</div>${(formId ? '</form>' : '')}</section></div>`;overlay.querySelector('input:not([type=hidden]),button')?.focus();}
function toast(message){const area=document.getElementById('toast-container'),el=document.createElement('div');el.className='toast';el.textContent=translatedError(message);area.append(el);setTimeout(()=>el.remove(),3500);}
function platformNotificationButton(){const count=notificationsAllowed()?(platformNotifications?.getUnreadCount()||0):0;return notificationTool({count,label:t('通知中心，{0}',[count?t('{0}条未读',[count]):t('暂无未读')]),disabled:!notificationsAllowed(),action:'platform-notifications'});}
function syncPlatformNotifications(){const node=app.querySelector('.notification-button');if(!node)return;node.outerHTML=platformNotificationButton();}
let active=initialParams.get('page')==='stores'?'stores':'kitchens',mobile=false;
document.addEventListener('kuraflow:language-change',()=>{if(!overlay.firstChild)render();});
function portalLinks(){return `<a class="text-button" href="/?login=kitchen" target="_blank" rel="noopener">${tx("管理端")}</a><a class="text-button" href="/?login=store" target="_blank" rel="noopener">${tx("门店端")}</a>`;}
function render(){setI18nText(document, () => t("平台管理 | 倉流 KURAFLOW"), "title");app.innerHTML=`<div class="app-shell ${mobile?'mobile-open':''}"><aside class="sidebar"><a class="brand">${sidebarBrandMarkup('platform')}</a><nav class="nav-list without-section-label"><button class="nav-item ${active==='kitchens'?'active':''}" data-action="platform-kitchens">${icon('store')}<span>${tx("中央厨房")}</span></button><button class="nav-item ${active==='stores'?'active':''}" data-action="platform-stores">${icon('store')}<span>${tx("门店管理")}</span></button>${principal.accountRole==='owner'?`<button class="nav-item ${active==='audit'?'active':''}" data-action="platform-audit">${icon('clipboard')}<span>${tx("操作记录")}</span></button>`:''}</nav><div class="sidebar-footer"><div class="platform-mobile-portals">${portalLinks()}</div><button type="button" class="sidebar-profile profile-entry" data-action="platform-own-team" ${ta("aria-label", "员工管理与我的账号")}><div class="user-avatar" data-platform-person-avatar>${profilePortrait()}</div><div><strong>${esc(principal.displayName)}</strong><span>${tx(principal.accountRole==='owner'?'平台负责人 · 员工管理':'平台管理员 · 我的账号')}</span></div></button></div></aside><div class="mobile-backdrop" data-action="platform-mobile-close"></div><main class="main-shell"><header class="topbar"><div class="breadcrumb"><button class="icon-button menu-button" data-action="platform-mobile" ${ta("aria-label", "打开菜单")}>${icon('menu')}</button></div><div class="topbar-right"><div class="platform-desktop-portals">${portalLinks()}</div><button class="text-button" data-action="platform-logout">${tx("退出")}</button>${topbarTools(flowUI?.launcher({compact:true})||'',platformNotificationButton())}</div></header><div class="page-content">${accounts.page()}<footer class="page-footer"><span>${tx("倉流 KURAFLOW")}</span><span>${tx("平台管理")}</span></footer></div></main></div>`;syncMobileShell(app,mobile);flowUI?.sync();}
const accounts=createAccountsUI({request,principal,escape:esc,button,icon,modal,closeOverlay,toast,render,recoveredDraft,onProfileChange:syncPlatformProfile,onFeatureChange:()=>{flowUI?.refreshStatus();refreshLanguagePolicy();},onSectionChange:section=>{active=section==='team'?(active==='stores'?'stores':'kitchens'):section==='customer'?'kitchens':section;if(section==='kitchens')history.replaceState(null,'','?login=platform');},onDirectoryChange:tenantId=>{history.replaceState(null,'','?'+new URLSearchParams({login:'platform',page:'stores',...(tenantId?{tenant:tenantId}:{})}));}});
initSelectControls();
if(initialParams.get('page')==='stores')accounts.openStores(initialParams.get('tenant')||'');
document.addEventListener('click',async event=>{const el=event.target.closest('[data-action]');if(!el||el.disabled||el.dataset.busy)return;const action=el.dataset.action;if(action==='platform-overlay'&&event.target!==el)return;event.preventDefault();el.dataset.busy='true';try{if(action==='close'||action==='platform-overlay')closeOverlay();else if(action==='platform-logout'){await webPush.unsubscribe({bestEffort:true});await request('/api/accounts/logout',{});location.href='/?login=platform';}else if(action==='platform-mobile'){mobile=!mobile;syncMobileShell(app,mobile,{focus:true});}else if(action==='platform-mobile-close'){mobile=false;syncMobileShell(app,false,{focus:true});}else if(action==='platform-own-team'){mobile=false;accounts.openPlatformTeam();}else if(action==='platform-notifications'){platformNotifications.open();}else if(action==='platform-kitchens'){mobile=false;active='kitchens';accounts.openKitchens();}else if(action==='platform-stores'){mobile=false;accounts.openStores();}else if(action==='platform-audit'){mobile=false;active='audit';accounts.openAudit();}else if(action.startsWith('accounts-'))await accounts.handleAction(action,el);else await platformNotifications?.handleAction(action,el);}catch(e){toast(e.message);}finally{delete el.dataset.busy;}});
document.addEventListener('submit',async event=>{if(!event.target.getAttribute?.('id')?.startsWith('accounts-'))return;event.preventDefault();const form=event.target,submit=form.querySelector('[type=submit]');if(submit.disabled)return;submit.disabled=true;try{await accounts.handleSubmit(form);}catch(e){toast(e.message);}finally{submit.disabled=false;}});
document.addEventListener('change',event=>accounts.handleChange(event.target));
const searchInput=createSearchInput({ids:['accounts-search'],onSearch:value=>accounts.search(value)});
document.addEventListener('input',event=>searchInput.handleInput(event));
document.addEventListener('keydown',event=>{if(!overlay.firstChild){if(event.key==='Escape'&&mobile){event.preventDefault();mobile=false;syncMobileShell(app,false,{focus:true});}return;}if(event.key==='Escape')closeOverlay();if(event.key==='Tab'){const nodes=[...overlay.querySelectorAll('button,input,textarea,select,a[href]')].filter(el=>!el.disabled&&el.getClientRects().length);if(!nodes.length)return;const first=nodes[0],last=nodes.at(-1);if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}}});
platformNotifications=createNotificationsUI({
 list:params=>request('/api/notifications?'+new URLSearchParams({...params,includeDemo:params.includeDemo?'1':'0'})),
 markRead:body=>request('/api/notifications/read',body),modal,button,icon,escape:esc,
 enabled:notificationsAllowed,includeDemo:()=>false,push:webPush,onCount:count=>{syncPlatformNotifications();void webPush.setBadge(count);},
 onNavigate:async item=>{closeOverlay();if(item.targetType==='team')accounts.openPlatformTeam();else accounts.openCustomer(item.tenantId||item.targetId);},
});
flowUI=createFlowUI({enabled:true,portal:'platform',principal,canConfigure:principal.accountRole==='owner',onConfigure:()=>accounts.openPlatformFlowConfig(),getContext:()=>({page:active}),onOpen:()=>{mobile=false;syncMobileShell(app,false);},onNavigate:url=>{const query=new URL(url,location.origin).searchParams,tenant=query.get('tenant');if(query.get('page')==='team')accounts.openPlatformTeam();else if(tenant)accounts.openCustomer(tenant);else accounts.openKitchens();}});
document.addEventListener('kuraflow:ui-features',event=>{portalFeatures=event.detail||{};syncPlatformNotifications();if(!notificationsAllowed()){if(document.getElementById('notification-center'))closeOverlay();void webPush.setBadge(0);}platformNotifications.refresh();});
render();platformNotifications.refresh();
