import assert from 'node:assert/strict';
import {test} from 'node:test';
import {todayInTokyo,cartDateForVisit} from '../src/shared/business-date.js';

const at=value=>Date.parse(value);
const draft=(changes={})=>({cart:{},cartUnits:{},cartNote:'',cartDeliveryDate:'',...changes});

test('today is the Tokyo calendar day across UTC, month and year boundaries',()=>{
  for(const [instant,day] of [
    ['2026-11-15T14:59:59.999Z','2026-11-15'],
    ['2026-11-15T15:00:00.000Z','2026-11-16'],
    ['2026-11-16T00:00:00.000Z','2026-11-16'],
    ['2026-11-30T15:00:00.000Z','2026-12-01'],
    ['2026-12-31T15:00:00.000Z','2027-01-01'],
    ['2028-02-28T15:00:00.000Z','2028-02-29'],
  ])assert.equal(todayInTokyo(at(instant)),day,instant);
});

test('default clock values are evaluated on each call rather than captured at import',t=>{
  let now=at('2026-11-15T14:59:59.999Z');
  t.mock.method(Date,'now',()=>now);
  assert.equal(todayInTokyo(),'2026-11-15');
  now=at('2026-11-15T15:00:00.000Z');
  assert.equal(todayInTokyo(),'2026-11-16');
  assert.equal(cartDateForVisit(draft()),'2026-11-16');
  now=at('2026-11-15T19:00:00.000Z');
  assert.equal(todayInTokyo(),'2026-11-16');
  assert.equal(cartDateForVisit(draft()),'2026-11-17');
});

test('empty-cart defaults retain the exact Tokyo 04:00 submission cutoff',()=>{
  assert.equal(cartDateForVisit(draft(),at('2026-11-16T03:59:59.999+09:00')),'2026-11-16');
  assert.equal(cartDateForVisit(draft(),at('2026-11-16T04:00:00.000+09:00')),'2026-11-17');
  assert.equal(cartDateForVisit(draft(),at('2026-11-16T04:00:00.001+09:00')),'2026-11-17');
  assert.equal(cartDateForVisit(draft(),at('2026-12-31T04:00:00.000+09:00')),'2027-01-01');
});

test('an empty visit ignores persisted past or future delivery dates and whitespace-only notes',()=>{
  const now=at('2026-11-16T12:00:00+09:00');
  for(const date of ['2026-10-17','2026-11-16','2026-11-20','2030-01-01']){
    assert.equal(cartDateForVisit(draft({cartDeliveryDate:date}),now),'2026-11-17');
    assert.equal(cartDateForVisit(draft({cartDeliveryDate:date,cartNote:' \n\t '}),now),'2026-11-17');
  }
  assert.equal(cartDateForVisit(draft({cart:{p1:0},cartDeliveryDate:'2026-11-20'}),now),'2026-11-17');
});

test('real product and note-only drafts preserve valid unexpired delivery choices',()=>{
  const now=at('2026-11-16T12:00:00+09:00');
  for(const state of [
    draft({cart:{p1:2},cartDeliveryDate:'2026-11-20'}),
    draft({cart:{p1:.5},cartUnits:{p1:'KG'},cartDeliveryDate:'2026-11-20'}),
    draft({cartNote:'请从后门配送',cartDeliveryDate:'2026-11-20'}),
  ])assert.equal(cartDateForVisit(state,now),'2026-11-20');
  const todayDraft=draft({cart:{p1:1},cartDeliveryDate:'2026-11-16'});
  assert.equal(cartDateForVisit(todayDraft,at('2026-11-16T03:59:59.999+09:00')),'2026-11-16');
  assert.equal(cartDateForVisit(todayDraft,at('2026-11-16T04:00:00+09:00')),'2026-11-17');
});

test('expired or invalid draft dates use the earliest selectable day',()=>{
  const now=at('2026-11-16T12:00:00+09:00');
  for(const date of ['2026-10-17','2026-11-16','2026-11-31','2026-02-29','2026-1-2','invalid','',null,undefined]){
    const state=draft({cart:{p1:2},cartNote:'保留订单备注',cartDeliveryDate:date});
    assert.equal(cartDateForVisit(state,now),'2026-11-17',String(date));
  }
});

test('date selection is pure and leaves saved quantities, units, notes and dates intact',()=>{
  const now=at('2026-11-16T12:00:00+09:00');
  for(const date of ['2026-10-17','2026-11-20']){
    const state=draft({cart:{p1:2,p2:.75},cartUnits:{p1:'箱',p2:'KG'},cartNote:'中文备注\n第二行',cartDeliveryDate:date,activeStoreId:'store-a'});
    const original=structuredClone(state);
    Object.freeze(state.cart);Object.freeze(state.cartUnits);Object.freeze(state);
    assert.equal(cartDateForVisit(state,now),date==='2026-10-17'?'2026-11-17':date);
    assert.deepEqual(state,original);
  }
});
