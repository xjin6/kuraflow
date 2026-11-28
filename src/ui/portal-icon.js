import {registerKuraFlowServiceWorker} from '../features/notifications/web-push.js';

// Public derivatives of the approved 04-Square-Icon assets; no account data.
const portalColors = { platform: 'purple', kitchen: 'blue', admin: 'blue', store: 'orange', client: 'orange' };
const manifestPortals={platform:'platform',kitchen:'kitchen',admin:'kitchen',store:'store',client:'store'};
const themeColors={purple:'#C4AFE9',blue:'#A7BED4',orange:'#EDAD7D'};

export function portalBrandColor(portal) {
  return portalColors[portal] || 'blue';
}

export function setPortalIcon(portal) {
  const color = portalBrandColor(portal);
  const manifestPortal=manifestPortals[portal]||'kitchen';
  document.documentElement.dataset.portalTheme = color;
  const base = `/public/brand/kuraflow-${color}`;
  for (const [id, rel, type, sizes, href] of [
    ['portal-icon-png', 'icon', 'image/png', '32x32', `${base}-32.png`],
    ['portal-icon-svg', 'icon', 'image/svg+xml', 'any', `${base}.svg`],
    ['portal-touch-icon', 'apple-touch-icon', 'image/png', '180x180', `${base}-apple-touch.png`],
  ]) {
    let link = document.getElementById(id);
    if (!link) {
      link = document.createElement('link');
      link.id = id;
      document.head.append(link);
    }
    link.rel = rel;
    link.type = type;
    link.setAttribute('sizes', sizes);
    if (link.getAttribute('href') !== href) link.setAttribute('href', href);
  }
  let manifest=document.getElementById('portal-manifest');
  if(!manifest){manifest=document.createElement('link');manifest.id='portal-manifest';manifest.rel='manifest';document.head.append(manifest);}
  manifest.setAttribute('href',`/public/manifests/kuraflow-${manifestPortal}.webmanifest`);
  let appTitle=document.querySelector('meta[name="apple-mobile-web-app-title"]');
  if(!appTitle){appTitle=document.createElement('meta');appTitle.name='apple-mobile-web-app-title';document.head.append(appTitle);}
  appTitle.content='倉流';
  const theme=document.querySelector('meta[name="theme-color"]');if(theme)theme.content=themeColors[color];
}

const params = new URLSearchParams(location.search);
setPortalIcon(params.get('login') || params.get('portal') || (params.get('view') === 'client' ? 'store' : 'kitchen'));
if(!globalThis.__KURAFLOW_SERVICE_WORKER_STARTED__){
  globalThis.__KURAFLOW_SERVICE_WORKER_STARTED__=true;
  void registerKuraFlowServiceWorker().catch(()=>{});
}
