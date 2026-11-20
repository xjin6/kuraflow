// Decode locally before upload. Mobile photo providers may supply an empty MIME
// type, a HEIC name with converted JPEG bytes, or a file backed by the picker.
export const IMAGE_ACCEPT='image/png,image/jpeg,image/webp,image/heic,image/heif,.heic,.heif';
export function isImageFile(file) {
  return /^image\/(png|jpeg|webp|heic|heif)$/.test(file?.type||'') || /\.(png|jpe?g|webp|heic|heif)$/i.test(file?.name||'');
}
export function fileBytes(file) {
  if(typeof file.arrayBuffer==='function')return file.arrayBuffer();
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();reader.onload=()=>resolve(reader.result);
    reader.onerror=()=>reject(new Error('图片无法读取。'));reader.readAsArrayBuffer(file);
  });
}
export async function readLocalImage(file,{signal,maxBytes=10*1024*1024,maxSide=2048,onDecoded}={}) {
  if(!isImageFile(file))throw new Error('请选择 JPG、PNG、WebP 或 HEIC 图片。');
  if(!file.size||file.size>maxBytes)throw new Error('请选择不超过 10 MB 的文件。');
  signal?.throwIfAborted();
  // Own the bytes before the input is cleared or the page is rerendered.
  const bytes=await fileBytes(file);signal?.throwIfAborted();
  const head=new Uint8Array(bytes,0,Math.min(bytes.byteLength,12));
  const mime=head[0]===255&&head[1]===216?'image/jpeg':head[0]===137&&head[1]===80?'image/png':String.fromCharCode(...head.slice(8,12))==='WEBP'?'image/webp':file.type;
  const url=URL.createObjectURL(new Blob([bytes],{type:mime})),image=new Image();
  try {
    await new Promise((resolve,reject)=>{
      const finish=error=>{clearTimeout(timer);signal?.removeEventListener('abort',abort);image.onload=image.onerror=null;error?reject(error):resolve();};
      const abort=()=>finish(signal.reason||new DOMException('Aborted','AbortError'));
      const timer=setTimeout(()=>finish(new Error('图片读取超时，请重新选择图片。')),45000);
      signal?.addEventListener('abort',abort,{once:true});
      image.onload=()=>finish();image.onerror=()=>finish(new Error(/hei[cf]/i.test(file.type+' '+file.name)?'此浏览器无法读取 HEIC，请选择 JPG 图片或截图。':'图片无法读取。'));
      image.src=url;
    });
    signal?.throwIfAborted();
    if(!image.naturalWidth||!image.naturalHeight||image.naturalWidth*image.naturalHeight>60000000)throw new Error('图片分辨率过大，请缩小后上传。');
    // Let segmented readers consume the decoded source while its object URL
    // is alive, without first making a full-size intermediate canvas/JPEG.
    if(typeof onDecoded==='function')return await onDecoded(image);
    const scale=Math.min(1,maxSide/Math.max(image.naturalWidth,image.naturalHeight));
    const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
    const context=canvas.getContext('2d');if(!context)throw new Error('图片无法读取。');
    context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height);context.drawImage(image,0,0,canvas.width,canvas.height);
    const normalized=new Image();normalized.src=canvas.toDataURL('image/jpeg',.94);
    await normalized.decode();canvas.width=canvas.height=1;return normalized;
  } finally {image.src='';URL.revokeObjectURL(url);}
}

export function cropJPEG(canvas,maxBytes=190000) {
  // JPEG encoding is supported on iOS; WebP may silently fall back to PNG.
  const output=document.createElement('canvas');output.width=canvas.width;output.height=canvas.height;
  const context=output.getContext('2d');context.fillStyle='#fff';context.fillRect(0,0,output.width,output.height);context.drawImage(canvas,0,0);
  try {
    for(let quality=.9;quality>=.29;quality-=.1){const data=output.toDataURL('image/jpeg',quality);if(data.startsWith('data:image/jpeg;base64,')&&atob(data.split(',')[1]).length<=maxBytes)return data;}
    throw new Error('图片内容过于复杂，请选择其他图片。');
  } finally {output.width=output.height=1;}
}
