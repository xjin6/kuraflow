import {test} from 'node:test';
import assert from 'node:assert/strict';
import {decimalRound,decimalSum,decimalProduct,decimalRatio,decimalTax} from '../../src/shared/decimal-money.js';
import {resolveUnitPrice} from '../../src/shared/unit-pricing.js';

test('decimal multiplication, reciprocal conversion and tax keep half-up midpoints exact',()=>{
  assert.equal(decimalProduct([106.11,2.5]),265.28);
  assert.equal(decimalProduct([100.6,.375]),37.73);
  assert.equal(decimalRound(1.005),1.01);
  assert.equal(decimalRound(-1.005),-1.01);
  assert.equal(decimalSum([.1,.2]),.3);
  assert.equal(decimalRatio([1],[8]),.13);
  assert.equal(decimalProduct([1e-3,10611]),10.61);
  assert.equal(decimalTax(170.45,'exclusive',.1),17.05);
  assert.equal(decimalTax(1.65,'inclusive',.1),.15);
  assert.equal(decimalTax(123.45,'inclusive',0),0);
});

test('financial arithmetic agrees with an independent integer-cent and gram oracle',()=>{
  for(const cents of [139,145,10060,10611,10697,11363,100005,999999])for(const grams of [1,25,125,375,500,1500,2500])for(const rate of [0,8,10]){
    const netCents=(BigInt(cents)*BigInt(grams)+500n)/1000n;
    const amount=decimalProduct([cents/100,grams/1000]);
    assert.equal(amount,Number(netCents)/100);
    for(const basis of ['exclusive','inclusive']){
      const denominator=BigInt(basis==='inclusive'?100+rate:100);
      const taxCents=(netCents*BigInt(rate)*2n+denominator)/(2n*denominator);
      assert.equal(decimalTax(amount,basis,rate/100),Number(taxCents)/100,JSON.stringify({cents,grams,rate,basis}));
    }
  }
});

test('derived unit prices use decimal ratios while direct historical prices are untouched',()=>{
  const units=[{unit:'箱',perBase:1},{unit:'KG',perBase:2.5}];
  const quotes={KG:{price:106.11,taxBasis:'exclusive',taxRate:.08}},before=structuredClone(quotes);
  assert.equal(resolveUnitPrice(units,quotes,'箱').price,265.28);
  quotes.箱={...quotes.KG,price:265.27};
  assert.equal(resolveUnitPrice(units,quotes,'箱').price,265.27);
  assert.deepEqual(quotes.KG,before.KG);
});
