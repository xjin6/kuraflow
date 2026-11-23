// Financial inputs are decimal values, not the binary result of an earlier
// multiplication. Keep their ratios exact until the requested rounding step.
const gcd=(a,b)=>{a=a<0n?-a:a;while(b){[a,b]=[b,a%b];}return a||1n;};
const ratio=(n,d=1n)=>{if(!d)throw new RangeError('Invalid decimal divisor');if(d<0n){n=-n;d=-d;}const by=gcd(n,d);return {n:n/by,d:d/by};};
function decimal(value){
  if(!['number','string'].includes(typeof value)||!Number.isFinite(Number(value)))throw new TypeError('Invalid decimal amount');
  const match=/^([+-]?)(\d+)(?:\.(\d*))?(?:e([+-]?\d+))?$/i.exec(String(value).trim());
  if(!match)throw new TypeError('Invalid decimal amount');
  const digits=match[3]||'',scale=digits.length-Number(match[4]||0);
  const n=BigInt((match[1]==='-'?'-':'')+match[2]+digits);
  return scale>=0?ratio(n,10n**BigInt(scale)):ratio(n*10n**BigInt(-scale));
}
const add=(a,b)=>ratio(a.n*b.d+b.n*a.d,a.d*b.d);
const multiply=(a,b)=>ratio(a.n*b.n,a.d*b.d);
const divide=(a,b)=>ratio(a.n*b.d,a.d*b.n);
function rounded(value,digits){
  if(!Number.isSafeInteger(digits)||digits<0||digits>12)throw new RangeError('Invalid decimal precision');
  const scale=10n**BigInt(digits),negative=value.n<0n,n=(negative?-value.n:value.n)*scale;
  const integral=n/value.d+(n%value.d*2n>=value.d?1n:0n);
  return Number(negative?-integral:integral)/Number(scale);
}
export const decimalRound=(value,digits=2)=>rounded(decimal(value),digits);
export const decimalSum=(values,digits=2)=>rounded(values.reduce((sum,value)=>add(sum,decimal(value)),ratio(0n)),digits);
export const decimalProduct=(values,digits=2)=>rounded(values.reduce((product,value)=>multiply(product,decimal(value)),ratio(1n)),digits);
export function decimalRatio(numerators,denominators,digits=2){
  const product=values=>values.reduce((result,value)=>multiply(result,decimal(value)),ratio(1n));
  return rounded(divide(product(numerators),product(denominators)),digits);
}
export function decimalTax(total,basis,rate){
  const tax=multiply(decimal(total),decimal(rate));
  return rounded(basis==='inclusive'?divide(tax,add(ratio(1n),decimal(rate))):tax,2);
}
// Persisted v1/unmarked orders retain exactly the calculation they used before
// the decimal policy was introduced. Do not apply this helper to new quotes.
export const legacyRoundMoney=value=>Math.round((Number(value)+Number.EPSILON)*100)/100;
