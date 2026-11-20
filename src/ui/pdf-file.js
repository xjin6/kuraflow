// File identity and bytes shared by PDF delivery and preview. No UI or network.
export function safePDFFilename(name) {
  const value=String(name||'納品書').normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,'_').replace(/\.pdf$/i,'').trim().replace(/[. ]+$/g,'');
  const chars=Array.from(value||'納品書');
  // Keep the identifying suffix (order/day and split group) when a store name
  // is unusually long, so beverage/other PDFs cannot collapse to one ZIP name.
  let stem=chars.length>170?chars.slice(0,110).join('')+'_'+chars.slice(-59).join(''):chars.join('');
  // Native share targets create temporary files. Bound UTF-8 bytes as well as
  // characters so long CJK names fit common 255-byte filesystem name limits.
  const encoder=new TextEncoder();
  if(encoder.encode(stem+'.pdf').length>240){
    const fit=(values,budget)=>{let result='',size=0;for(const char of values){const length=encoder.encode(char).length;if(size+length>budget)break;result+=char;size+=length;}return result;};
    const suffix=Array.from(fit(chars.slice(-59).reverse(),100)).reverse().join('');
    stem=fit(chars.slice(0,110),235-encoder.encode(suffix).length)+'_'+suffix;
  }
  return stem+'.pdf';
}
export function pdfFile(name,bytes) {
  const data=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes);
  if(data.length<100||new TextDecoder().decode(data.subarray(0,5))!=='%PDF-'||!new TextDecoder().decode(data.subarray(-1024)).includes('%%EOF'))throw new Error('PDF 文件不完整，请重新生成。');
  return new File([data],safePDFFilename(name),{type:'application/pdf'});
}
