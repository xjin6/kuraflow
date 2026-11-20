export const ISSUER_FIELDS=['name','address','phone','representative','registrationNumber','sealUrl'];
export function publicDocumentIssuer(value={}) {
  return Object.fromEntries(ISSUER_FIELDS.filter(key=>typeof value[key]==='string').map(key=>[key,value[key]]));
}
export function issuerFromSettings(settings={},company={}) {
  const saved=publicDocumentIssuer(settings.issuer||{});
  return {...publicDocumentIssuer({name:settings.companyName||company.name||'',address:company.address||'',phone:company.phone||'',representative:company.representative||company.contact||'',registrationNumber:''}),...saved};
}

export function documentIssuerSignature(snapshot) {
  const issuer=snapshot?.issuer;if(!issuer||typeof issuer!=='object'||Array.isArray(issuer))return null;
  return JSON.stringify(ISSUER_FIELDS.map(key=>{let value=issuer[key]??'';if(typeof value==='string')value=key==='registrationNumber'?value.normalize('NFKC').trim().toUpperCase():value.trim();return [key,value];}));
}
