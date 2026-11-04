import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {JSDOM} from 'jsdom';
const bundle=(await build({entryPoints:['src/ui/image-file.js'],bundle:true,write:false,format:'iife',globalName:'Images'})).outputFiles[0].text;
function fixture(t,{decodeFails=false}={}){
 const dom=new JSDOM('',{runScripts:'outside-only'}),w=dom.window;t.after(()=>w.close());w.eval(bundle);const blobs=[],revoked=[],encodings=[];
 w.URL.createObjectURL=blob=>{blobs.push(blob);return 'blob:photo';};w.URL.revokeObjectURL=url=>revoked.push(url);
 w.Image=class{constructor(){this.naturalWidth=8064;this.naturalHeight=6048;}set src(value){if(value)queueMicrotask(()=>decodeFails?this.onerror?.():this.onload?.());}decode(){return Promise.resolve();}};
 w.HTMLCanvasElement.prototype.getContext=()=>({fillRect(){},drawImage(){}});w.HTMLCanvasElement.prototype.toDataURL=function(mime){encodings.push({mime,width:this.width,height:this.height});return 'data:image/jpeg;base64,/9j/2Q==';};
 return {w,blobs,revoked,encodings};
}
test('picker-converted HEIC/JPEG bytes and empty MIME filenames are accepted, images shrink before cropping',async t=>{
 const h=fixture(t);const file=new File([new Uint8Array([255,216,255,0])],'IMG_1000.HEIC',{type:'image/heic'});
 await h.w.Images.readLocalImage(file);assert.equal(h.blobs[0].type,'image/jpeg');assert.equal(h.encodings[0].width,2048);assert.equal(h.encodings[0].height,1536);assert.equal(h.encodings[0].mime,'image/jpeg');assert.deepEqual(h.revoked,['blob:photo']);
 assert.equal(h.w.Images.isImageFile({name:'IMG.JPG',type:''}),true);assert.equal(h.w.Images.isImageFile({name:'x.svg',type:'image/svg+xml'}),false);
});
test('unsupported HEIC decoder is an actionable format error and releases temporary URL',async t=>{
 const h=fixture(t,{decodeFails:true});await assert.rejects(h.w.Images.readLocalImage(new File(['HEIC'],'photo.heic',{type:'image/heic'})),/此浏览器无法读取 HEIC/);assert.deepEqual(h.revoked,['blob:photo']);
});
test('crop encodes JPEG without relying on WebP and rejects an oversized result',t=>{
 const h=fixture(t),canvas=h.w.document.createElement('canvas');canvas.width=512;canvas.height=512;assert.match(h.w.Images.cropJPEG(canvas),/^data:image\/jpeg/);assert.ok(h.encodings.every(e=>e.mime==='image/jpeg'));
 h.w.HTMLCanvasElement.prototype.toDataURL=()=> 'data:image/jpeg;base64,'+'AAAA'.repeat(100000);assert.throws(()=>h.w.Images.cropJPEG(canvas),/过于复杂/);
});
test('aborted reading does not start image decode or upload',async t=>{
 const h=fixture(t),abort=new AbortController();abort.abort();await assert.rejects(h.w.Images.readLocalImage(new File(['x'],'x.png'),{signal:abort.signal}),{name:'AbortError'});assert.equal(h.blobs.length,0);
});
