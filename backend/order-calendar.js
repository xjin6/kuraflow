import {orderCalendarRange} from '../src/shared/order-calendar.js';
const fail=(message,status=400)=>{throw Object.assign(new Error(message),{status,publicError:true});};
export async function getOrderCalendar(db,principal,params) {
  if(!principal||!['admin','store'].includes(principal.role)||!principal.tenantId)fail('无权查看订单日历。',403);
  const {from,to}=orderCalendarRange(params.get('from'),params.get('to'));
  const requestedStore=params.get('store')||'',includeDemo=params.get('includeDemo')||'0';
  if(!['0','1'].includes(includeDemo))fail('订单日历参数不正确。');
  if(principal.role==='store'&&(!principal.storeId||(requestedStore&&requestedStore!==principal.storeId)))fail('无权查看其他门店。',403);
  const storeId=principal.role==='store'?principal.storeId:requestedStore;
  const tenant=await db.prepare('SELECT core_json FROM tenants WHERE id=?').bind(principal.tenantId).first();
  if(!tenant)fail('公司资料尚未初始化。',404);
  if(storeId&&!JSON.parse(tenant.core_json).stores.some(store=>store.id===storeId&&!store.deletedAt))fail('请选择有效的门店。',403);
  // Aggregate the entire saved history, not just the latest operational page.
  const result=await db.prepare(`SELECT json_extract(data_json,'$.deliveryDate') AS date,count(*) AS count FROM orders
    WHERE tenant_id=? AND json_extract(data_json,'$.deliveryDate')>=? AND json_extract(data_json,'$.deliveryDate')<=?
    AND coalesce(json_extract(data_json,'$.deletedAt'),'')='' AND stage<>'cancelled' ${storeId?'AND store_id=?':''}
    ${includeDemo==='1'?'':"AND coalesce(json_extract(data_json,'$.isDemo'),0)=0"}
    GROUP BY json_extract(data_json,'$.deliveryDate') ORDER BY date`).bind(principal.tenantId,from,to,...(storeId?[storeId]:[])).all();
  return {from,to,counts:result.results.map(row=>({date:row.date,count:Number(row.count)}))};
}
