import {build} from 'esbuild';
import fs from 'node:fs/promises';
import path from 'node:path';
import {projectRoot as root,browserSources,styleSources,iconSources,privateSeed} from '../lib/project-paths.mjs';
await import('./build-pdf-engine.mjs');
const target=path.join(root,'dist-cloud');
await fs.rm(target,{recursive:true,force:true});
await fs.mkdir(target,{recursive:true});
const sourceAlias={name:'private-data-boundary',setup(b){
 b.onResolve({filter:/business-data\.js$/},()=>({path:path.join(root,browserSources['cloud-seed.js'])}));
 b.onLoad({filter:/\/data\.js$/},async args=>({contents:(await fs.readFile(args.path,'utf8')).replace("export const DEMO_DATE = '2026-10-08';","export const DEMO_DATE = new Date(Date.now()+32400000).toISOString().slice(0,10);"),loader:'js'}));
}};
await build({entryPoints:[path.join(root,browserSources['cloud-bootstrap.js']),path.join(root,browserSources['portal-icon.js'])],outdir:path.join(target,'assets'),bundle:true,splitting:true,format:'esm',platform:'browser',target:['safari17','chrome120'],minify:true,sourcemap:false,entryNames:'[name]-[hash]',chunkNames:'chunk-[hash]',metafile:true,plugins:[sourceAlias]}).then(async result=>{
 // Inspect the dependency graph without embedding private values in source.
 const privateInputs=Object.keys(result.metafile.inputs).filter(input=>{
  const relative=path.relative(root,path.resolve(input)).split(path.sep).join('/');
  return relative===privateSeed||relative==='src/shared/business-data.js'||/^(?:materials|materials-derived|private-deploy|private-preview)\//.test(relative);
 });
 if(privateInputs.length)throw new Error('Private local data must not enter the browser bundle.');
 const entry=Object.entries(result.metafile.outputs).find(([,v])=>v.entryPoint?.endsWith('cloud-bootstrap.js'))?.[0];
 if(!entry)throw new Error('Cloud entry missing');
 const script='/'+path.relative(target,path.resolve(entry)).split(path.sep).join('/');
 const iconEntry=Object.entries(result.metafile.outputs).find(([,v])=>v.entryPoint?.endsWith('portal-icon.js'))?.[0];
 if(!iconEntry)throw new Error('Portal icon entry missing');
 const iconScript='/'+path.relative(target,path.resolve(iconEntry)).split(path.sep).join('/');
 let html=await fs.readFile(path.join(root,'index.html'),'utf8');
 html=html.replace('<link rel="stylesheet" href="./styles.css" />','<link rel="stylesheet" href="/cloud.css" /><link rel="stylesheet" href="./styles.css" />').replace('<script type="module" src="./app.js"></script>',`<script type="module" src="${script}"></script>`);
 html=html.replace('<script type="module" src="./portal-icon.js"></script>',`<script type="module" src="${iconScript}"></script>`);
 await fs.writeFile(path.join(target,'index.html'),html);
});
for(const [file,source] of Object.entries({...styleSources,...iconSources}))await fs.copyFile(path.join(root,source),path.join(target,file));
await fs.cp(path.join(root,'public/product-images'),path.join(target,'public/product-images'),{recursive:true});
await fs.cp(path.join(root,'public/fonts'),path.join(target,'public/fonts'),{recursive:true});
await fs.mkdir(path.join(target,'public/brand'),{recursive:true});
// Publish only the approved portal assets, not archived brand drafts.
for(const color of ['blue','purple','orange'])for(const suffix of ['.svg','-32.png','-apple-touch.png','-kanji.svg','-english.svg','-sidebar-kanji.svg','-sidebar-english.svg']){
 const file=`kuraflow-${color}${suffix}`;
 await fs.copyFile(path.join(root,'public/brand',file),path.join(target,'public/brand',file));
}
for(const color of ['blue','purple','orange'])for(const size of [192,512]){
 const file=`kuraflow-${color}-${size}.png`;
 await fs.copyFile(path.join(root,'public/brand',file),path.join(target,'public/brand',file));
}
await fs.cp(path.join(root,'public/manifests'),path.join(target,'public/manifests'),{recursive:true});
await build({entryPoints:[path.join(root,browserSources['service-worker.js'])],outfile:path.join(target,'service-worker.js'),bundle:true,format:'iife',platform:'browser',target:['safari17','chrome120'],minify:true});
await fs.mkdir(path.join(target,'public/vendor'),{recursive:true});
await fs.mkdir(path.join(target,'public/vendor/pdfjs'),{recursive:true});
for(const name of ['pdf.mjs','pdf.worker.min.mjs'])await fs.copyFile(path.join(root,'node_modules/pdfjs-dist/legacy/build',name),path.join(target,'public/vendor/pdfjs',name));
for(const name of ['cmaps','standard_fonts'])await fs.cp(path.join(root,'node_modules/pdfjs-dist',name),path.join(target,'public/vendor/pdfjs',name),{recursive:true});
await fs.copyFile(path.join(root,'node_modules/pdfjs-dist/LICENSE'),path.join(target,'public/vendor/pdfjs/LICENSE'));

await fs.copyFile(path.join(root,'public/vendor/pdf-engine.LICENSE.txt'),path.join(target,'public/vendor/pdf-engine.LICENSE.txt'));
await fs.copyFile(path.join(root,'public/vendor/zip-engine.LICENSE.txt'),path.join(target,'public/vendor/zip-engine.LICENSE.txt'));
await fs.writeFile(path.join(target,'_headers'),`/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: no-referrer\n  X-Frame-Options: DENY\n  Permissions-Policy: camera=(), microphone=(), geolocation=()\n  Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'\n/service-worker.js\n  Cache-Control: no-cache\n/public/manifests/*\n  Content-Type: application/manifest+json\n`);
await build({entryPoints:[path.join(root,browserSources['flow-attachment-reader.js'])],outfile:path.join(target,'public/vendor/flow-attachment-reader.js'),bundle:true,format:'esm',platform:'browser',target:['safari17','chrome120'],minify:true});
console.log('Cloud bundle built; private catalogue/cost/account/statement data excluded.');

await fs.copyFile(path.join(root,'public/vendor/opencc-LICENSE.txt'),path.join(target,'public/vendor/opencc-LICENSE.txt'));
