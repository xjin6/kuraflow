import {BUSINESS_CLIENT_HEADER,BUSINESS_CLIENT_CAPABILITY} from '../src/shared/business-client.js';

// This only negotiates the business payload format. Identity, scope and origin
// must already have been checked; a client capability is never authorization.
export function assertBusinessClient(request){
  if(request.headers.get(BUSINESS_CLIENT_HEADER)!==BUSINESS_CLIENT_CAPABILITY){
    throw Object.assign(new Error('页面已更新，请刷新后继续；提交结果不明时，请先核对最近订单。'),{status:409,code:'CLIENT_UPDATE_REQUIRED',publicError:true});
  }
}
