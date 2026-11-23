export const RECIPIENT_FIELDS=Object.freeze(['name','address','contact','phone']);
const publicStore=value=>Object.fromEntries(RECIPIENT_FIELDS.filter(key=>typeof value?.[key]==='string').map(key=>[key,value[key]]));
export function publicDocumentRecipient(snapshot){
  if(!snapshot?.store||typeof snapshot.store!=='object'||Array.isArray(snapshot.store))return null;
  return {version:1,store:publicStore(snapshot.store)};
}
export const recipientFromStore=store=>({version:1,store:publicStore(store)});
export function documentRecipientSignature(snapshot){
  const safe=publicDocumentRecipient(snapshot);
  return safe?JSON.stringify(RECIPIENT_FIELDS.map(key=>[key,(safe.store[key]||'').trim()])):null;
}
export function orderRecipient(order,currentStore){
  const saved=publicDocumentRecipient(order.documentRecipient);
  // Missing historical snapshots keep the established fallback; reading an old
  // order never manufactures a snapshot from today's master record.
  return saved?{id:order.storeId,...saved.store}:currentStore||{id:order.storeId,name:order.storeName||'门店信息未记录'};
}
