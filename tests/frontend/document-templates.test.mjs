import test from 'node:test';
import assert from 'node:assert/strict';
import {documentRecords,documentTemplate} from '../../src/shared/document-templates.js';
import {orderSettlement,roundAmount} from '../../src/shared/settlement-data.js';
const item=(productId,category,extra={})=>({productId,category,productName:productId,qty:3,unit:'瓶',price:33.33,taxBasis:'exclusive',taxRate:.08,...extra});
function fixture(items,extra={}){return orderSettlement({getStore:()=>({id:'s1',name:'模板测试门店'}),getProduct:()=>({category:'饮品'})},{id:'o1',storeId:'s1',deliveryDate:'2026-11-03',items,shipping:500,shippingTax:50,...extra});}
test('general is default and retains the complete original record',()=>{
  const record=fixture([item('水','饮品'),item('饭','常温品')]);assert.equal(documentTemplate(undefined),'general');assert.equal(documentTemplate('untrusted'),'general');assert.equal(documentRecords(record)[0].record,record);assert.throws(()=>documentRecords(record,'untrusted'),/模板/);
});
test('split partitions once with independently summed historical amounts, taxes and single freight',()=>{
  const record=fixture([item('饮品A','饮品'),item('其他品','常温品',{price:19.99,taxBasis:'inclusive',taxRate:.1}),item('饮品B','饮品',{qty:1,price:100})]),before=structuredClone(record),docs=documentRecords(record,'beverage-split');
  assert.deepEqual(docs.map(d=>d.kind),['beverages','other']);assert.deepEqual(docs[0].record.lines.map(l=>l.productId),['饮品A','饮品B']);assert.equal(docs[1].record.lines[0].productId,'其他品');
  for(const key of ['amount','net','tax','gross'])assert.equal(roundAmount(docs.reduce((sum,d)=>sum+d.record[key],0)),record[key]);
  assert.equal(docs[0].record.shipping,0);assert.equal(docs[1].record.shipping,500);assert.equal(docs[1].record.shippingTax,50);assert.deepEqual(record,before);
});
test('empty groups are omitted and a single remaining document retains freight',()=>{
  for(const category of ['饮品','冷冻品']){const docs=documentRecords(fixture([item('p',category)]),'beverage-split');assert.equal(docs.length,1);assert.equal(docs[0].record.shipping,500);}
  assert.equal(documentRecords(fixture([]),'beverage-split').length,0);
});
test('stored category wins over later catalogue changes; missing historical category uses catalogue',()=>{
  const record=fixture([item('old','冷冻品'),item('legacy',undefined),item('empty','')]);const docs=documentRecords(record,'beverage-split');assert.deepEqual(docs[0].record.lines.map(l=>l.productId),['legacy']);assert.deepEqual(docs[1].record.lines.map(l=>l.productId),['old','empty']);
});
test('unknown price or tax is isolated to its own document and never becomes zero tax',()=>{
  const docs=documentRecords(fixture([item('水','饮品'),item('未报价','常温品',{price:null})]),'beverage-split');
  assert.notEqual(docs[0].record.gross,null);assert.equal(docs[0].record.taxUnknown,0);assert.equal(docs[1].record.gross,null);assert.equal(docs[1].record.tax,null);assert.equal(docs[1].record.unpriced,1);
});
