import {countDeliveryOrders} from '../../shared/order-calendar.js';
export function createOrderCalendarProvider({model,ui,principal,isCloud,request}) {
  return input=>{
    let storeId='';
    if(input.id==='admin-date'&&ui.role==='admin')storeId='';
    else if(input.id==='delivery-date'&&ui.role==='client'){storeId=principal?.storeId||model.state.activeStoreId;if(!storeId)return null;}
    else if(input.dataset.dispatchField==='deliveryDate'&&ui.role==='admin'){
      storeId=document.querySelector('[data-dispatch-field="storeId"]')?.value;
      if(!storeId)return null;
    }else return null;
    return {key:JSON.stringify([ui.role,storeId,model.revision||0]),load:({from,to,signal})=>isCloud
      ?request('/api/order-calendar?'+new URLSearchParams({from,to,...(storeId?{store:storeId}:{})}),undefined,{signal})
      :Promise.resolve(countDeliveryOrders(model.state.orders,{from,to,storeId,includeDemo:true}))};
  };
}
