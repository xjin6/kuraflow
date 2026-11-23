import {t, tx, ta, setI18nText, configureLanguage, languagePicker, translatedError} from "../i18n/index.js";
import {initSelectControls} from '../ui/ui-controls.js';
import {hydrateMaterialSources} from '../shared/cloud-seed.js';
import {setPortalIcon,portalBrandColor} from '../ui/portal-icon.js';
import {businessClientHeaders} from '../shared/business-client.js';
const app=document.getElementById('app'),query=new URLSearchParams(location.search);
const requested=query.get('login')||query.get('portal');
const portal=requested==='platform'?'platform':requested==='store'||query.get('view')==='client'?'store':'kitchen';
configureLanguage({portal,multilingualEnabled:true});
let tab=query.get('tab')==='admin'?'admin':'owner';
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function request(path,body){const response=await fetch(path,{credentials:'same-origin',cache:'no-store',headers:businessClientHeaders(body===undefined?{}:{'Content-Type':'application/json'}),...(body===undefined?{}:{method:'POST',body:JSON.stringify(body)})});let data;try{data=await response.json();}catch{throw new Error('服务器响应未完整接收，请重试。');}if(!response.ok)throw new Error(data.error||'操作未完成。');return data;}
initSelectControls();
function shell(contents){
 const color=portalBrandColor(portal);
 app.innerHTML=`<main class="cloud-entry" data-portal="${portal}"><div class="login-language">${languagePicker()}</div><section class="cloud-login section-card accounts-login"><div class="cloud-wordmark" role="img" ${ta("aria-label", "倉流 KuraFlow")}><img class="cloud-wordmark-kanji" src="/public/brand/kuraflow-${color}-kanji.svg" width="247" height="124" alt=""><img class="cloud-wordmark-english" src="/public/brand/kuraflow-${color}-english.svg" width="551" height="104" alt=""></div>${contents}</section></main>`;
}
function login(message='',value=''){
 const platform=portal==='platform',master=tab==='owner',title=platform?'平台登录':portal==='kitchen'?'管理端登录':'门店端登录';
 setI18nText(document, () => t("{0} | 倉流 KURAFLOW", [t(title)]), "title");
 shell(`<h1>${tx(title)}</h1>${(`<div class="account-login-methods"><div class="tabs account-login-tabs" role="tablist" ${ta("aria-label", "登录身份")}><button type="button" role="tab" aria-selected="${master}" class="tab ${master?'active':''}" data-login-tab="owner">${tx("负责人登录")}</button><button type="button" role="tab" aria-selected="${!master}" class="tab ${!master?'active':''}" data-login-tab="admin">${tx("管理员登录")}</button></div></div>`)}<form id="account-login" method="post"><div class="account-login-fields">${(platform&&master ? `<div class="field"><label for="login-key">${tx("平台密钥")}</label><input class="input" id="login-key" name="key" type="password" autocomplete="current-password" ${ta("placeholder", "粘贴平台密钥")} required maxlength="256"></div>` : (master ? `<div class="field"><label for="login-code">${tx("负责人码")}</label><input class="input account-master-input" id="login-code" name="code" value="${esc(value)}" autocomplete="off" spellcheck="false" autocapitalize="characters" placeholder="XXXX-XXXX-XXXX-XXXX" required maxlength="64"></div>` : `<div class="field"><label for="login-username">${tx("账号名")}</label><input class="input" id="login-username" name="username" value="${esc(value)}" autocomplete="username" required maxlength="32"></div><div class="field"><label for="login-password">${tx("密码")}</label><input class="input" id="login-password" name="password" type="password" autocomplete="current-password" required maxlength="128"></div>`))}</div><div class="cloud-login-error" role="alert">${esc(translatedError(message))}</div><button class="btn btn-primary cloud-login-button" type="submit">${tx("登录")}</button></form><div class="account-login-footer">${(!platform ? `<p class="form-hint">${(master ? tx("使用 16 位负责人码，无需额外密码。") : tx("账号由负责人创建；忘记密码请联系负责人。"))}</p>` : '')}${(platform ? `<nav class="accounts-login-links" ${ta("aria-label", "切换登录入口")}>${[['kitchen','管理端'],['store','门店端']].map(([key,label])=>`<a class="text-button" href="/?login=${key}">${tx(label)}</a>`).join('')}</nav>` : '')}</div>`);
 document.querySelectorAll('[data-login-tab]').forEach(button=>button.addEventListener('click',()=>{tab=button.dataset.loginTab;history.replaceState(null,'','?'+new URLSearchParams({login:portal,tab}));login();document.querySelector(`[data-login-tab="${tab}"]`).focus({preventScroll:true});}));
 const form=document.getElementById('account-login');
 form.addEventListener('submit',async event=>{event.preventDefault();const submit=form.querySelector('[type=submit]');if(submit.disabled)return;submit.disabled=true;try{const values=Object.fromEntries(new FormData(form));await request(platform&&master?'/api/accounts/platform-login':master?'/api/accounts/master-login':'/api/accounts/login',{...values,portal});location.replace(platform?'/?login=platform':portal==='store'?'/?view=client':'/?page=overview');}catch(error){login(error.message,form.elements.namedItem(master?'code':'username')?.value||'');}});
}
async function enter(principal){
 setPortalIcon(principal.role);
 const policy=principal.role==='platform'?{multilingualEnabled:true}:await request('/api/ui-features').catch(()=>({multilingualEnabled:false}));
 configureLanguage({portal,tenantId:principal.tenantId||'',userId:principal.userId||principal.id||'',multilingualEnabled:policy.multilingualEnabled===true,policyLoader:()=>request('/api/ui-features')});
 window.__KURAFLOW_UI_FEATURES__=policy;
 shell(`<h1>${tx("正在载入工作台")}</h1>`);
 if(principal.role==='platform'){window.__KURAFLOW_ACCOUNT_PRINCIPAL__=principal;await import('./platform-app.js');return;}
 const session=await request('/api/state');if(!session.principal||!session.state)throw new Error('登录状态不完整。');
 if(session.principal.role==='admin')hydrateMaterialSources(await request('/api/admin/materials'));else hydrateMaterialSources({company:{name:session.state.settings?.companyName||'倉流'}});
 window.__KURAFLOW_FLOW_ENABLED__=session.principal.role==='admin';
 window.__KURAFLOW_SESSION__=session;await import('./app.js');
}
shell(`<h1>${tx("正在连接倉流")}</h1>`);
try{const session=await request('/api/accounts/session'),expected={platform:'platform',kitchen:'admin',store:'store'}[portal];if(session.authenticated&&(!requested&&!query.has('view')||session.principal.role===expected))await enter(session.principal);else login();}catch(error){login(error.message||'网络连接失败，请重试。');}
