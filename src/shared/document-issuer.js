export const ISSUER_FIELDS=['name','address','phone','representative','registrationNumber','sealUrl'];
export function publicDocumentIssuer(value={}) {
  return Object.fromEntries(ISSUER_FIELDS.filter(key=>typeof value[key]==='string').map(key=>[key,value[key]]));
}
export function issuerFromSettings(settings={},company={}) {
  const saved=publicDocumentIssuer(settings.issuer||{});
  return {...publicDocumentIssuer({name:settings.companyName||company.name||'',address:company.address||'',phone:company.phone||'',representative:company.representative||company.contact||'',registrationNumber:''}),...saved};
}

// Only fill missing registration for the same named legal issuer. Addresses,
// representatives, seals and existing numbers belong to the saved document.
export function issuerForReissue(saved, current) {
  if (!saved) return publicDocumentIssuer(current);
  const issuer = publicDocumentIssuer(saved);
  if (issuer.registrationNumber?.trim()) return issuer;
  const number = current?.registrationNumber?.normalize('NFKC').trim().toUpperCase();
  const legalName = name => typeof name === 'string' ? name.normalize('NFKC').replace(/\s+/gu, '') : '';
  const name = legalName(issuer.name);
  if (name && name === legalName(current?.name) && /^T\d{13}$/.test(number || '')) {
    issuer.registrationNumber = number;
  }
  return issuer;
}

export function documentIssuerSignature(snapshot) {
  const issuer=snapshot?.issuer;if(!issuer||typeof issuer!=='object'||Array.isArray(issuer))return null;
  return JSON.stringify(ISSUER_FIELDS.map(key=>{let value=issuer[key]??'';if(typeof value==='string')value=key==='registrationNumber'?value.normalize('NFKC').trim().toUpperCase():value.trim();return [key,value];}));
}
