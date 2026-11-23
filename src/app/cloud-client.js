import { KitchenModel } from '../shared/data.js';
import {storeOrderExpectedQuotes} from '../features/orders/store-order-editor.js';
import {createOrderSubmissionStore} from '../shared/order-submission.js';
import {businessClientHeaders} from '../shared/business-client.js';

export const isCloud = Boolean(globalThis.__KURAFLOW_SESSION__);
export const principal = globalThis.__KURAFLOW_SESSION__?.principal || null;
const fulfillmentArities={setStage:2,packLine:3,confirmPackLine:2,setPackLineDone:3,setPackingShortage:4,setPackingShortfall:4,confirmDelivery:2,setPackingNote:4,resolvePackingIssue:2};

export function imageDataBlob(data) {
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(data);
  if (!match) throw new Error('图片格式不正确，请重新选择图片。');
  const bytes = Uint8Array.from(atob(match[2]), character => character.charCodeAt(0));
  return new Blob([bytes], { type: match[1] });
}

export async function cloudRequest(path, body, options = {}) {
  let response;
  const headers=businessClientHeaders(options.headers);
  if(body!==undefined&&!Object.keys(headers).some(name=>name.toLowerCase()==='content-type'))headers['Content-Type']='application/json';
  try {
    response = await fetch(path, {
      credentials: 'same-origin', cache: 'no-store',
      ...(body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      ...options,
      headers,
    });
  } catch (error) {
    if (options.signal?.aborted) throw options.signal.reason || error;
    throw new Error('网络连接中断，请检查网络后重试。');
  }
  let data;
  try { data = await response.json(); }
  catch {
    // An interrupted success response must remain retryable with the original
    // command key; treating it as success can duplicate a saved store/order.
    if (response.ok) throw new Error('服务器响应未完整接收，请重试。');
    data = {};
  }
  if (!response.ok) {
    if (response.status === 401 && isCloud) {
      window.dispatchEvent(new CustomEvent('kuraflow-session-expired'));
    }
    const error = new Error(data.error || '操作未完成，请稍后重试。');
    error.status = response.status;
    error.code = data.code;
    throw error;
  }
  return data;
}

export function createCloudModel(session) {
  const model = Object.create(KitchenModel.prototype);
  const draftKey = `kuraflow-draft:${session.principal.tenantId}:${session.principal.userId}`;
  let storage = null;
  try { storage = window.localStorage; } catch { /* Drafts can live in memory. */ }
  let draft = {};
  try { draft = JSON.parse(storage?.getItem(draftKey) || '{}'); } catch { /* Ignore damaged drafts. */ }
  const submissionStore = createOrderSubmissionStore(storage, session.principal);
  model.getPendingOrderSubmission = () => {
    try { const saved = submissionStore.read(); return saved ? {requestId:saved.requestId,deliveryDate:saved.args[2],units:Object.fromEntries(Object.entries(saved.args[4]).filter(([id,unit])=>Number(saved.args[1][id])>0&&typeof unit==='string'&&unit.length>0&&unit.length<=32))} : null; }
    catch { return storage ? {unreadable:true} : null; }
  };
  model.getCartQuote = (storeId,productId,unit) => {
    try {const saved=submissionStore.read(),quote=saved?.expectedQuotes?.[productId];if(saved?.args[0]===storeId&&quote?.unit===unit)return {...quote};}catch{/* Corrupt recovery remains blocked; the catalogue can still be displayed. */}
    return model.getUnitQuote(storeId,productId,unit);
  };
  model.pending = 0;
  model.revision = session.revision;
  model.state = session.state;
  const apply = snapshot => {
    model.reportHistoryReady = snapshot.orders.filter(order=>order.stage==='delivered').length<100&&snapshot.orders.filter(order=>order.stage==='cancelled').length<100;
    model.reportHistoryError = '';
    const previous = model.state || {};
    model.state = { ...snapshot, cart: previous.cart || {}, cartUnits: previous.cartUnits || {},
      cartNote: previous.cartNote || '', cartDeliveryDate: previous.cartDeliveryDate || '',
      activeStoreId: session.principal.role === 'store' ? session.principal.storeId : previous.activeStoreId || snapshot.activeStoreId || snapshot.stores[0]?.id || '' };
    // Completed records are immutable. Keep fetched history reachable in an
    // open detail page while the next revision's reporting pages are loading.
    const orderIds=new Set(snapshot.orders.map(order=>order.id));
    model.state.orders=[...snapshot.orders,...(previous.orders||[]).filter(order=>['delivered','cancelled'].includes(order.stage)&&!orderIds.has(order.id))];
    const productIds=new Set(snapshot.products.map(product=>product.id));
    model.state.products=[...snapshot.products,...(previous.products||[]).filter(product=>!productIds.has(product.id)).map(product=>({...product,catalogueHidden:true,basePrice:null,stock:0}))];
    if (!model.getStores().some(s => s.id === model.state.activeStoreId)) {
      model.state.activeStoreId = model.getStores()[0]?.id || '';
      model.state.cart = {}; model.state.cartUnits = {}; model.state.cartNote = '';
    }
    for (const id of Object.keys(model.state.cart)) {
      if (!model.getProduct(id) || model.getProduct(id).deletedAt) { delete model.state.cart[id]; delete model.state.cartUnits[id]; }
    }
    if (session.principal.role === 'store' && !model.getPendingOrderSubmission()) model.normalizeStoreCart(session.principal.storeId);
  };
  model.state = { ...session.state, ...draft };
  try {const saved=submissionStore.read();if(saved)Object.assign(model.state,{activeStoreId:saved.args[0],cart:{...saved.args[1]},cartUnits:{...saved.args[4]},cartDeliveryDate:saved.args[2],cartNote:saved.args[3]});}catch{/* Recovery UI reports unreadable storage without issuing another request. */}
  apply(session.state);
  model.save = () => {
    const { cart, cartUnits, cartNote, cartDeliveryDate, activeStoreId } = model.state;
    try { storage?.setItem(draftKey, JSON.stringify({ cart, cartUnits, cartNote, cartDeliveryDate, activeStoreId })); } catch { /* Server records are already persisted. */ }
    return model.state;
  };
  model.reset = () => { throw new Error('线上业务数据不能恢复为演示数据。'); };
  const keys = new Map(), pending = new Map();
  let queue = Promise.resolve();
  model.confirmDispatchOrder=body=>{
    model.pending++;
    // Assisted entry and ordinary commands update the same business snapshot.
    // Queue both so a slower earlier response cannot overwrite a newer one.
    const operation=queue.catch(()=>{}).then(async()=>{
      const data=await cloudRequest('/api/flow/dispatch/confirm',body);if(!data.result?.id)throw new Error('服务器响应未完整接收，请重试。');if(data.state)apply(data.state);model.revision=data.revision??model.revision;model.save();window.dispatchEvent(new CustomEvent('kuraflow-notifications-changed'));return data.result;
    }).finally(()=>{model.pending--;});
    queue=operation;return operation;
  };
  model.command = (type, args, extra = {}) => {
    if(Object.hasOwn(fulfillmentArities,type)&&extra.expectedOrderVersion===undefined){const order=model.state.orders.find(row=>row.id===args[0]);extra={...extra,expectedOrderVersion:order?.editVersion||0};}
    // Reuse the key on a network retry so one click cannot create two orders.
    const fingerprint = JSON.stringify({ type, args, ...extra });
    if (pending.has(fingerprint)) return pending.get(fingerprint);
    const idempotencyKey = keys.get(fingerprint) || crypto.randomUUID();
    keys.set(fingerprint, idempotencyKey);
    model.pending++;
    const operation = queue.catch(() => {}).then(async () => {
      try {
        const data = await cloudRequest('/api/commands', { type, args, idempotencyKey, ...extra });
        if(!data.state||typeof data.state!=='object'||!Object.hasOwn(data,'result')||!Number.isSafeInteger(data.revision))throw new Error('服务器响应未完整接收，请重试。');
        if (data.state) apply(data.state);
        model.revision = data.revision ?? model.revision;
        keys.delete(fingerprint);
        if(type!=='submitOrder')model.save();
        window.dispatchEvent(new CustomEvent('kuraflow-notifications-changed'));
        return data.result;
      } catch (error) {
        if (error.code!=='CLIENT_UPDATE_REQUIRED' && error.status && error.status < 500) keys.delete(fingerprint);
        if (error.status === 409 && error.code!=='CLIENT_UPDATE_REQUIRED') {
          const current = await cloudRequest('/api/state');
          apply(current.state); model.revision = current.revision;
          window.dispatchEvent(new CustomEvent('kuraflow-state-changed'));
        }
        throw error;
      }
    }).finally(() => { model.pending--; pending.delete(fingerprint); });
    queue = operation;
    pending.set(fingerprint, operation);
    return operation;
  };
  for (const type of ['purgeManualTask','updateManualTask','reorderManualTasks','setProductCost','enableUnlimitedStock','createQuotePlan','deleteQuotePlan','restoreQuotePlan','renameQuotePlan','setQuotePlanPrice','setQuotePlanProductAvailability','setStoreQuotePlan','setQuotePlanMembers','setWarehouseStock', 'setWarehouseUnitStock', 'setStoreUnitAllocation', 'setStoreAllocation', 'setUnitQuote', 'setSaleUnits', 'setSaleUnitEquations', 'setPrice', 'deleteStore', 'setStock', 'packLine', 'confirmPackLine', 'setPackLineDone', 'setPackingShortage', 'setPackingShortfall', 'setOrderDocumentNote', 'setPackingNote', 'resolvePackingIssue', 'resolveOrderIssue', 'setStage', 'remindOrder', 'recordIssue', 'confirmDelivery', 'importProducts', 'deleteProduct', 'restoreProduct', 'addManualTask', 'setManualTaskDone', 'setManualTaskDueDate', 'deleteManualTask', 'restoreManualTask']) {
    model[type] = (...args) => model.command(type, args);
  }
  for(const [type,arity] of Object.entries(fulfillmentArities))model[type]=(...args)=>model.command(type,args.slice(0,arity),args[arity]===undefined?{}:{expectedOrderVersion:args[arity]});
  model.setOrderDocumentTemplate=(id,template,version,requestId)=>model.command('setOrderDocumentTemplate',[id,template,version],requestId?{idempotencyKey:requestId}:{});
  model.createPreorderLedger=(value,requestId)=>model.command('createPreorderLedger',[value],requestId?{idempotencyKey:requestId}:{});
  model.adjustPreorderLedger=(id,changes,version,requestId)=>model.command('adjustPreorderLedger',[id,changes,version],requestId?{idempotencyKey:requestId}:{});
  model.redeemPreorderLedger=(id,selection,version,requestId)=>model.command('redeemPreorderLedger',[id,selection,version],requestId?{idempotencyKey:requestId}:{});
  model.getStoreAccessCode = async storeId => (await cloudRequest('/api/admin/store-code',{storeId})).accessCode;
  const uploadedImages = new Map();
  const withUploadedImage = async value => {
    const data = { ...value };
    if (data.image?.startsWith('data:')) {
      const image = imageDataBlob(data.image);
      if (image.size > 200 * 1024) throw new Error('压缩后的图片仍大于 200 KB，请选择更小的图片。');
      const digest = await crypto.subtle.digest('SHA-256', await image.arrayBuffer());
      const fingerprint = image.type + ':' + Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
      // Keep only the digest and URL, not image contents. Reusing the uploaded
      // URL preserves command identity when a committed save needs a retry.
      let upload = uploadedImages.get(fingerprint);
      if (!upload) {
        upload = cloudRequest('/api/images', undefined, { method: 'POST', headers: { 'Content-Type': image.type }, body: image })
          .then(result => result.url)
          .catch(error => { uploadedImages.delete(fingerprint); throw error; });
        uploadedImages.set(fingerprint, upload);
      }
      data.image = await upload;
    }
    return data;
  };
  model.addProduct = async product => model.command('addProduct', [await withUploadedImage(product)]);
  model.addStore = async store => model.command('addStore', [await withUploadedImage(store)]);
  model.updateStore = async (storeId, store) => model.command('updateStore', [storeId, await withUploadedImage(store)]);
  let submittingOrder = null;
  model.submitOrder = (storeId, cart, date, note) => {
    if (submittingOrder) return submittingOrder;
    let capturedRecovery;
    try {capturedRecovery=submissionStore.read();}catch(error){return Promise.reject(error);}
    const run = async () => {
      // Capture the recovery intent before waiting for another tab's Web Lock.
      // Its successful cleanup must not turn this queued retry into a new order.
      let saved = capturedRecovery || submissionStore.read();
      if (!saved) {
        const units = {...model.state.cartUnits};
        const expectedQuotes = Object.fromEntries(Object.keys(cart).filter(id => Number(cart[id]) > 0).map(id => {
          const unit = model.getCartUnit(id), quote = model.getUnitQuote(storeId, id, unit);
          units[id] = unit;
          return [id, {unit, price:quote.price, taxBasis:quote.taxBasis, taxRate:quote.taxRate, perBase:model.getUnitFactor(id, unit)}];
        }));
        saved = submissionStore.write({requestId:crypto.randomUUID(),args:[storeId,{...cart},date,note||'',units],expectedQuotes});
      }
      try {
        // Replay the original payload, even when today's prices/cutoff changed.
        const result = await model.command('submitOrder', saved.args, {expectedQuotes:saved.expectedQuotes,idempotencyKey:saved.requestId});
        if (!result?.id || result.storeId !== saved.args[0]) throw new Error('服务器响应未完整接收，请重试。');
        const latestDraft=JSON.parse(storage.getItem(draftKey)||'{}');
        const latestSubmission=submissionStore.read();
        const quantities=value=>JSON.stringify(Object.entries(value||{}).filter(([,qty])=>Number(qty)>0).map(([id,qty])=>[id,Number(qty)]).sort(([a],[b])=>a.localeCompare(b)));
        const sameDraft=latestDraft.activeStoreId===saved.args[0]&&quantities(latestDraft.cart)===quantities(saved.args[1])
          &&(latestDraft.cartNote||'')===saved.args[3]&&latestDraft.cartDeliveryDate===saved.args[2]
          &&Object.keys(saved.expectedQuotes).every(id=>(latestDraft.cartUnits?.[id]||saved.expectedQuotes[id].unit)===saved.args[4][id]);
        let nextDraft=latestDraft;
        if(latestSubmission?.requestId===saved.requestId){
          if(sameDraft){
            nextDraft={cart:{},cartUnits:{},cartNote:'',cartDeliveryDate:'',activeStoreId:saved.args[0]};
            const encoded=JSON.stringify(nextDraft);storage.setItem(draftKey,encoded);
            if(storage.getItem(draftKey)!==encoded)throw new Error('无法保存提交状态，请允许本站存储后重试。');
          }
          submissionStore.clear(saved.requestId);
        }
        // A different tab may already have confirmed this request and started a
        // fresh draft. Adopt it without overwriting its storage or request key.
        Object.assign(model.state,{cart:{...nextDraft.cart},cartUnits:{...nextDraft.cartUnits},cartNote:nextDraft.cartNote||'',cartDeliveryDate:nextDraft.cartDeliveryDate||'',activeStoreId:nextDraft.activeStoreId||saved.args[0]});
        return result;
      } catch (error) {
        // Authentication loss/rate limiting cannot prove an earlier attempt
        // did not commit. Only a definitive validation rejection releases it.
        if (error.code!=='CLIENT_UPDATE_REQUIRED' && error.status >= 400 && error.status < 500 && ![401,403,408,429].includes(error.status)) submissionStore.clear(saved.requestId);
        error.submissionUncertain = Boolean(model.getPendingOrderSubmission());
        throw error;
      }
    };
    const locks = globalThis.navigator?.locks;
    submittingOrder = (locks ? locks.request(submissionStore.key,run) : run()).finally(() => {submittingOrder = null;});
    return submittingOrder;
  };
  model.updateStoreOrder = async (orderId,changes,expectedVersion,expectedQuotes,requestId) => {
    const order=model.state.orders.find(row=>row.id===orderId);
    if(!order||session.principal.role!=='store'||order.storeId!==session.principal.storeId)throw new Error('无法查看该订单。');
    const result=await model.command('updateStoreOrder',[orderId,changes,expectedVersion],{expectedQuotes:expectedQuotes??storeOrderExpectedQuotes(model,order,changes),...(requestId?{idempotencyKey:requestId}:{})});
    if(result?.id!==orderId)throw new Error('服务器响应未完整接收，请重试。');return result;
  };
  model.cancelStoreOrder = async (orderId,expectedVersion,requestId) => {const result=await model.command('cancelStoreOrder',[orderId,expectedVersion],requestId?{idempotencyKey:requestId}:{});if(result?.id!==orderId)throw new Error('服务器响应未完整接收，请重试。');return result;};
  model.refresh = async () => {
    if (model.pending) return false;
    const before = model.revision;
    const data = await cloudRequest('/api/state');
    // A command might have begun while the refresh request was in flight.
    if (model.pending || model.revision !== before) return false;
    const profileKeys=['avatarUrl','avatarVersion','organizationAvatarUrl','organizationAvatarVersion','displayName'];
    const profileChanged=Boolean(data.principal&&profileKeys.some(key=>data.principal[key]!==session.principal[key]));
    if(data.principal)for(const key of profileKeys)if(Object.hasOwn(data.principal,key))session.principal[key]=data.principal[key];
    if (data.revision === model.revision) return profileChanged;
    apply(data.state); model.revision = data.revision;
    return true;
  };
  let historyTask=null;
  model.loadReportHistory = () => {
    if (historyTask) return historyTask;
    if (model.reportHistoryReady) return Promise.resolve();
    const revision=model.revision;
    model.reportHistoryError='';
    historyTask=(async()=>{
      const orders=[],products=new Map();let cursor=0;
      do {
        const page=await cloudRequest(`/api/order-history?revision=${revision}&cursor=${cursor}`);
        if (model.revision!==revision || model.pending) return;
        orders.push(...page.orders);for(const product of page.products||[])products.set(product.id,product);cursor=page.nextCursor;
      } while(cursor!==null);
      model.state.orders=[...model.state.orders.filter(order=>!['delivered','cancelled'].includes(order.stage)),...orders];
      const knownProducts=new Set(model.state.products.map(product=>product.id));
      model.state.products.push(...[...products.values()].filter(product=>!knownProducts.has(product.id)));
      model.reportHistoryReady=true;
    })().catch(async error=>{
      if(model.revision!==revision)return;
      if(error.code==='HISTORY_CHANGED') {try {await model.refresh();} catch(refreshError) {model.reportHistoryError=refreshError.message;return;}}
      model.reportHistoryError=error.message;
    }).finally(()=>{historyTask=null;});
    return historyTask;
  };
  return model;
}
