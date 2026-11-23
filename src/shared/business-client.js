export const BUSINESS_CLIENT_HEADER='X-Kuraflow-Business-Client';
export const BUSINESS_CLIENT_CAPABILITY='money-v2-recipient-v1';

export function businessClientHeaders(input={}){
  const entries=Array.isArray(input)?input:typeof input?.entries==='function'?input.entries():Object.entries(input||{});
  return {...Object.fromEntries([...entries].filter(([key])=>String(key).toLowerCase()!==BUSINESS_CLIENT_HEADER.toLowerCase())),[BUSINESS_CLIENT_HEADER]:BUSINESS_CLIENT_CAPABILITY};
}
