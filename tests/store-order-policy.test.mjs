import assert from 'node:assert/strict';
import {test} from 'node:test';
import {earliestStoreDeliveryDate, storeDeliveryDeadline, storeOrderSubmissionPolicy, storeOrderEditPolicy} from '../src/shared/store-order-policy.js';

test('store cutoff is delivery-day 04:00 JST, including the final millisecond before cutoff', () => {
  const date = '2026-12-02', deadline = Date.parse('2026-12-01T19:00:00Z');
  assert.equal(storeDeliveryDeadline(date), deadline);
  for (const before of ['2026-12-01T02:00:00+09:00', '2026-12-02T03:59:59.999+09:00']) assert.equal(storeOrderSubmissionPolicy(date, before).allowed, true);
  for (const after of ['2026-12-02T04:00:00+09:00', '2026-12-02T04:00:00.001+09:00']) assert.equal(storeOrderSubmissionPolicy(date, after).code, 'cutoff');
  assert.equal(storeOrderSubmissionPolicy('2026-12-03', deadline).allowed, true);
});

test('the first available delivery date follows Tokyo midnight and month/year boundaries', () => {
  assert.equal(earliestStoreDeliveryDate('2026-11-30T18:59:59.999Z'), '2026-12-01');
  assert.equal(earliestStoreDeliveryDate('2026-11-30T19:00:00Z'), '2026-12-02');
  assert.equal(earliestStoreDeliveryDate('2026-12-31T14:59:59Z'), '2027-01-01');
  assert.equal(earliestStoreDeliveryDate('2026-12-31T15:00:00Z'), '2027-01-01');
  assert.equal(earliestStoreDeliveryDate('2026-12-31T19:00:00Z'), '2027-01-02');
  assert.equal(storeDeliveryDeadline('2026-02-29'), null);
  assert.equal(storeDeliveryDeadline('2028-02-29'), Date.parse('2028-02-28T19:00:00Z'));
  assert.equal(storeOrderSubmissionPolicy('bad', Date.now()).allowed, false);
});

test('existing orders remain editable through ready stage even after the delivery cutoff', () => {
  const order = {stage:'pending',deliveryDate:'2026-12-02',items:[{packedQty:0}]};
  const now = '2026-12-02T03:59:59+09:00';
  assert.equal(storeOrderEditPolicy(order, now).editable, true);
  assert.equal(storeOrderEditPolicy(order, '2026-12-02T04:00:00+09:00').editable, true);
  for (const stage of ['pending','packing','ready']) assert.equal(storeOrderEditPolicy({...order,stage},'2026-12-02T10:00:00+09:00').editable,true);
  for (const stage of ['delivering','delivered','unknown']) assert.equal(storeOrderEditPolicy({...order,stage},now).code,'processing');
  assert.equal(storeOrderEditPolicy({...order,stage:'cancelled'},now).code,'cancelled');
  for (const item of [{packedQty:1},{packingVersion:1},{packingConfirmed:true},{shortageExcluded:true}]) assert.equal(storeOrderEditPolicy({...order,items:[item]},now).editable,true);
});
