import assert from 'node:assert/strict';
import {test} from 'node:test';
import {deliveryItems} from '../src/shared/fulfillment.js';
import {dailyOrderSummary,groupDailyOrders} from '../src/shared/daily-orders.js';
import {orderSettlement,settlementOrders,settlementSummary,monthlySettlement} from '../src/shared/settlement-data.js';
import {businessAnalytics,businessRange,businessTasks,savedAmount} from '../src/shared/overview-data.js';
import {deriveNotificationEvents,notificationCurrentStatus,orderHasOpenIssue} from '../src/shared/notification-domain.js';
import {countDeliveryOrders} from '../src/shared/order-calendar.js';
import {createFlowDataTools} from '../src/shared/flow-data.mjs';

const line={productId:'product-test',productName:'原商品名',qty:2,price:100,unit:'袋',taxBasis:'exclusive',taxRate:.08};
const order=(id,stage='pending')=>({id,storeId:'store-test',storeName:'测试门店',deliveryDate:'2026-11-07',date:'2026-11-06',submittedAt:'2026-11-06T01:00:00Z',stage,items:[{...line}],shipping:100,shippingTax:8});
function fixture(){
  const active=order('active'),cancelled={...order('cancelled','cancelled'),cancelledAt:'2026-11-06T02:00:00Z',editVersion:1,issue:'旧异常',items:[{...line,packingNote:'旧缺货说明'}]};
  const state={orders:[active,cancelled],stores:[{id:'store-test',name:'测试门店'}],products:[],inventory:{},manualTasks:[],settings:{currency:'JPY'}};
  const model={state,getStore:id=>state.stores.find(row=>row.id===id),getProduct:()=>({name:'新商品名',unit:'袋'}),getProducts:()=>[],getStock:()=>null};
  return {state,model,active,cancelled};
}

test('cancelled history remains intact but cannot enter delivery paperwork or day/month billing',()=>{
  const {model,state,active,cancelled}=fixture(),before=structuredClone(state);
  assert.deepEqual(deliveryItems(cancelled),[]);assert.deepEqual(savedAmount(cancelled),{amount:0,missing:0});
  assert.throws(()=>orderSettlement(model,cancelled),/已撤销/);
  assert.deepEqual(settlementOrders(model).map(row=>row.id),['active']);
  const summary=dailyOrderSummary(model,[cancelled,active]);
  assert.equal(summary.aggregation.count,1);assert.equal(summary.amount,200);assert.equal(summary.shipping,100);
  assert.equal(summary.summaryLines[0].qty,2);assert.deepEqual(summary.aggregation.orderIds,['active']);
  assert.equal(groupDailyOrders(model,[cancelled]).length,0);assert.throws(()=>dailyOrderSummary(model,[cancelled]),/没有可合并/);
  // Even a stale pre-cancellation settlement cannot leak back into monthly totals.
  const staleRecord={...orderSettlement(model,active),order:cancelled};
  assert.equal(settlementSummary([staleRecord]).count,0);assert.deepEqual(monthlySettlement([staleRecord]),[]);
  assert.deepEqual(state,before);
});

test('cancelled orders do not count as deliveries, analytics activity or unresolved business work',()=>{
  const {model,state,cancelled}=fixture(),range=businessRange('custom','2026-11-01','2026-11-07','2026-11-07');
  const summary=businessAnalytics(model,range);
  assert.deepEqual(summary.orders.map(row=>row.id),['active']);assert.equal(summary.current.count,0);
  assert.equal(orderHasOpenIssue(cancelled),false);
  assert.ok(businessTasks(model,'2026-11-07').tasks.every(task=>task.orderId!=='cancelled'));
  assert.deepEqual(countDeliveryOrders(state.orders,{from:'2026-11-01',to:'2026-11-30'}),{counts:[{date:'2026-11-07',count:1}]});
});

test('saved edits and cancellation each produce one event without replay noise or stale exceptions',()=>{
  const {state}=fixture();state.orders=state.orders.slice(0,1);
  const amended=structuredClone(state);amended.orders[0].editVersion=1;amended.orders[0].updatedAt='2026-11-06T02:00:00Z';amended.orders[0].items[0].qty=3;
  const metadata={eventKey:'request-edit',now:'2026-11-06T02:00:00Z'};
  const update=deriveNotificationEvents(state,amended,metadata);assert.equal(update.length,1);assert.equal(update[0].kind,'order_updated');assert.equal(update[0].title,'订单已修改');
  assert.deepEqual(deriveNotificationEvents(amended,structuredClone(amended),metadata),[]);
  const cancelled=structuredClone(amended);Object.assign(cancelled.orders[0],{stage:'cancelled',cancelledAt:'2026-11-06T02:01:00Z',editVersion:2,issue:'内部旧备注'});
  cancelled.orders[0].items[0].packingNote='内部缺货';
  const cancel=deriveNotificationEvents(amended,cancelled,{...metadata,eventKey:'request-cancel'});
  assert.equal(cancel.length,1);assert.equal(cancel[0].kind,'order_cancelled');assert.equal(cancel[0].createdAt,cancelled.orders[0].cancelledAt);
  assert.doesNotMatch(JSON.stringify(cancel),/内部/);
  assert.deepEqual(deriveNotificationEvents(cancelled,structuredClone(cancelled),metadata),[]);
  for(const kind of ['order_submitted','order_updated','packing_shortage','order_issue','order_cancelled'])assert.deepEqual(notificationCurrentStatus({kind,targetType:'order',targetId:'active',productId:'product-test'},cancelled),{label:'已撤销',resolved:true});
});

test('management Flow retains cancelled history with separate counts and no private change audit',async()=>{
  const {state}=fixture();state.orders[1].changeHistory=[{actorName:'PRIVATE ACTOR',items:[{costPrice:999}]}];
  const snapshot={tenantId:'tenant-test',companyName:'测试公司',revision:1,capturedAt:'2026-11-06T03:00:00Z',complete:true,state,materials:{}};
  const tools=createFlowDataTools({principal:{role:'admin',tenantId:'tenant-test',userId:'user-test'},loadSnapshot:async()=>snapshot});
  const summary=await tools.execute('flow_business_summary',{});
  assert.equal(summary.allOrderHistoryCount,2);assert.equal(summary.selectedOrderCount,1);assert.equal(summary.cancelledOrderCount,1);assert.equal(summary.stages.cancelled,1);assert.equal(summary.delivered.knownAmount,0);
  const record=await tools.execute('flow_get_record',{kind:'order',id:'cancelled'});
  assert.equal(record.data.stage,'cancelled');assert.equal(record.data.items.length,1);assert.equal(record.data.cancelledAt,state.orders[1].cancelledAt);
  assert.doesNotMatch(JSON.stringify(record),/PRIVATE ACTOR|costPrice|changeHistory/);
});
