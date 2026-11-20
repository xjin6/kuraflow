import {test} from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {zipSync,strToU8} from 'fflate';
import {readWorkbook,readDelimited,imagePartRegions} from '../../src/features/flow/flow-attachment-reader.js';
import {formatFlowText} from '../../src/features/flow/flow-ui.js';
const workbook=(sheet,shared='')=>zipSync({
 'xl/workbook.xml':strToU8('<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="报价" r:id="rId1"/></sheets></workbook>'),
 'xl/_rels/workbook.xml.rels':strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
 'xl/worksheets/sheet1.xml':strToU8(sheet),...(shared?{'xl/sharedStrings.xml':strToU8(shared)}:{}),
});

test('CSV keeps quoted cells, embedded newlines and zero; rejects incomplete quoting',()=>{
 const data=readDelimited('商品,价格,备注\r\n"牛肉,冷冻",0,"第一行\n第二行"\r\n');
 assert.match(data,/行 2: 牛肉,冷冻 \| 0 \| 第一行\n第二行/);
 assert.throws(()=>readDelimited('name,"unfinished'),/引号未闭合/);
});

test('xlsx uses saved values, retains source row numbers, and never evaluates formulas or XML entities',()=>{
 const dom=new JSDOM('');globalThis.DOMParser=dom.window.DOMParser;
 try{
  const parts=readWorkbook(workbook('<worksheet><sheetData><row r="4"><c r="A4" t="s"><v>0</v></c><c r="B4"><v>0</v></c><c r="C4"><f>HYPERLINK("https://bad")</f></c></row></sheetData></worksheet>','<sst><si><t>测试商品</t></si></sst>'));
  assert.equal(parts[0].label,'工作表 1 · 报价');assert.match(parts[0].text,/行 4: A4=测试商品 \| B4=0 \| C4=\[公式无已保存结果\]/);assert.doesNotMatch(parts[0].text,/https/);
  assert.throws(()=>readWorkbook(workbook('<!DOCTYPE x [<!ENTITY x SYSTEM "file:///private">]><worksheet/>')),/外部实体/);
  assert.throws(()=>readWorkbook(zipSync({'xl/sharedStrings.xml':new Uint8Array(2000001)})),/解压后过大/);
 }finally{dom.window.close();delete globalThis.DOMParser;}
});

test('attachment recognition tables render readable cells while model HTML remains escaped',()=>{
 const output=formatFlowText('| 商品 | 单价 |\n|---|---:|\n| <img src=x onerror=bad()> | 1200 |');
 assert.match(output,/<table>/);assert.match(output,/&lt;img/);assert.doesNotMatch(output,/<img/);assert.match(output,/<td>1200<\/td>/);
});

test('long screenshot regions retain top and bottom at readable width without overlaps or gaps',()=>{
 const parts=imagePartRegions(1080,9000);assert.equal(parts.length,5);assert.equal(parts[0].y,0);assert.equal(parts.at(-1).y+parts.at(-1).height,9000);assert.ok(parts.every(part=>part.width===1080&&part.height<=1800));
 for(let index=1;index<parts.length;index++)assert.equal(parts[index].y,parts[index-1].y+parts[index-1].height);
 assert.deepEqual(imagePartRegions(1200,1600),[{x:0,y:0,width:1200,height:1600}]);assert.throws(()=>imagePartRegions(1080,18000),/超过 6 张/);
 const wide=imagePartRegions(8000,1000);assert.equal(wide.at(-1).x+wide.at(-1).width,8000);assert.equal(wide[0].height,1000);
});

test('segmented attachment decoding uses source dimensions before any full-image canvas and releases its URL',async()=>{
 const {readLocalImage}=await import('../../src/ui/image-file.js'),OriginalImage=globalThis.Image,originalCreate=URL.createObjectURL,originalRevoke=URL.revokeObjectURL;let decoded,released='';
 class FixtureImage{naturalWidth=1080;naturalHeight=18000;set src(value){this.value=value;if(value)queueMicrotask(()=>this.onload?.());}get src(){return this.value;}}
 globalThis.Image=FixtureImage;URL.createObjectURL=()=> 'blob:source-fixture';URL.revokeObjectURL=url=>{released=url;};
 const file={name:'long.png',type:'image/png',size:4,arrayBuffer:async()=>new Uint8Array([137,80,78,71]).buffer};
 try{
   await assert.rejects(readLocalImage(file,{onDecoded:image=>{decoded=image;return imagePartRegions(image.naturalWidth,image.naturalHeight);}}),/超过 6 张/);
   assert.equal(decoded.naturalHeight,18000);assert.equal(decoded.src,'');assert.equal(released,'blob:source-fixture');
 }finally{globalThis.Image=OriginalImage;URL.createObjectURL=originalCreate;URL.revokeObjectURL=originalRevoke;}
});
