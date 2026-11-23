import test from 'node:test';
import assert from 'node:assert/strict';
import {packingCSV,csvCell} from '../src/shared/packing-export.js';
import {CURRENT_DOCUMENT_ROUNDING_POLICY} from '../src/shared/document-templates.js';

test('packing CSV preserves historical fields, quotes multiline data and exports delivered quantities only',()=>{
  const model={getStore:()=>({id:'s',name:'Current store'}),getProduct:()=>({name:'Current product',spec:'Current spec'})};
  const line={productId:'p',productName:'原品名,"引号"',spec:'',unit:'KG',qty:6,shortageQty:2,price:106.11,packedQty:4};
  const order={id:'one',storeId:'s',stage:'packing',deliveryDate:'2030-01-02',documentRecipient:{version:1,store:{name:'原店名',address:'原地址'}},documentRoundingPolicy:CURRENT_DOCUMENT_ROUNDING_POLICY,items:[line,{...line,productId:'excluded',shortageExcluded:true}],note:'第一行\n第二行'};
  const csv=packingCSV(model,[order,{...order,id:'cancelled',stage:'cancelled'}],{packing:'配货中'});
  assert.ok(csv.startsWith('\uFEFF"订单编号"'));
  assert.ok(csv.includes('"原店名"'));
  assert.ok(csv.includes('"原品名,""引号""","","KG","6","4","2","106.11","424.44"'));
  assert.ok(csv.includes('"第一行\n第二行"'));
  assert.doesNotMatch(csv,/Current|cancelled|excluded/);
  assert.equal(packingCSV(model,[{...order,stage:'cancelled'}],{}),null);
});

test('CSV formula-like strings remain literal while valid numeric cells keep their values',()=>{
  assert.equal(csvCell('=1+1'),'"\'=1+1"');
  assert.equal(csvCell(' \t@SUM(A1)'),'"\' \t@SUM(A1)"');
  assert.equal(csvCell(-12),'"-12"');
  assert.equal(csvCell('门店, "甲"'),'"门店, ""甲"""');
  assert.equal(csvCell(null),'""');
});
