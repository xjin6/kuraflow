import {createFileDelivery,pdfFile,openPDFFile,safePDFFilename} from '../../ui/file-delivery.js';
import {openPDFPrintWindow} from '../../ui/pdf-print.js';
import {t, tx, ta, setI18nText, getLocale} from "../../i18n/index.js";
import { orderMonth, orderSettlement, settlementOrders, settlementSummary, monthlySettlement, documentPayable, roundAmount } from '../../shared/settlement-data.js';
import {documentRecords,documentTemplate,orderDocumentTemplate} from '../../shared/document-templates.js';
import {issuerForReissue} from '../../shared/document-issuer.js';
import {deliveryPDFFilename} from '../../shared/document-filename.js';

export function createSettlementUI(ctx) {
  const { model, ui, escape:esc, money, button, icon, modal, activeStore, storeAvatar, company } = ctx;
  const delivery=createFileDelivery(ctx);
  let editingProfile=null;
  const allowed=value=>typeof value==='function'?value():Boolean(value);
  const stages = {pending:'待配货',packing:'配货中',ready:'待配送',delivering:'配送中',delivered:'已送达'};
  const issuer = () => ({...company,...model.state.settings?.issuer,name:model.state.settings?.issuer?.name || model.state.settings?.companyName || company.name});
  const ownStore = () => ui.role === 'client' ? activeStore().id : ui.settlementStore || '';
  const records = () => settlementOrders(model,{storeId:ownStore(),month:ui.settlementMonth,includeDemo:ui.settlementDemo,query:ui.query}).map(order=>orderSettlement(model,order,issuer()));
  const price = value => value == null ? tx('待确认') : money(value);
  const stateBadge = order => `<span class="status-badge ${esc(order.stage)}">${tx(stages[order.stage] || order.stage)}</span>`;
  const monthLabel=month=>/^\d{4}-(0[1-9]|1[0-2])$/.test(month)?new Intl.DateTimeFormat(getLocale(),{year:'numeric',month:'long',timeZone:'Asia/Tokyo'}).format(new Date(month+'-01T12:00:00+09:00')):String(month);
  function updateURL() {
    if (ui.role !== 'admin') return;
    const params = new URLSearchParams({page:'documents'});
    if (ui.settlementStore) params.set('store',ui.settlementStore);
    if (ui.settlementMonth) params.set('month',ui.settlementMonth);
    if (ui.settlementView === 'monthly') params.set('tab','monthly');
    if (ui.settlementDemo) params.set('demo','1');
    history.replaceState(null,'','?'+params);
  }
  function page() {
    const client = ui.role === 'client', storeId = ownStore();
    const store = model.getStore(storeId);
    const scopedOrders = model.state.orders.filter(order=>(!storeId||order.storeId===storeId) && (ui.settlementDemo || !order.isDemo));
    const months = [...new Set([...scopedOrders.map(orderMonth),...(ui.settlementMonth?[ui.settlementMonth]:[])])].filter(Boolean).sort().reverse();
    const rows = records(), summary = settlementSummary(rows), monthly = ui.settlementView === 'monthly';
    const storeIds = new Set(model.state.orders.map(order=>order.storeId));
    const stores = model.state.stores.filter(s=>!s.deletedAt||storeIds.has(s.id));
    const heading = `<div class="page-heading management-heading"><div class="management-heading-main"><h1>${(client ? tx("我的月结与统计") : tx("月结统计"))}</h1><div class="management-tabs" role="tablist" ${ta("aria-label", "结算分区")}>${[['orders','订单结算'],['monthly','月度统计']].map(([key,label])=>`<button class="management-tab ${ui.settlementView===key?'active':''}" role="tab" aria-selected="${ui.settlementView===key}" data-action="settlement-tab" data-tab="${key}"><strong>${tx(label)}</strong></button>`).join('')}</div></div><div class="settlement-profile-slot">${client?"":button(tx("纳品书资料"),"document-profile","secondary",allowed(ctx.canEditDocumentProfile)?"":"data-action-placeholder disabled tabindex=\"-1\" aria-hidden=\"true\"")+button(tx("预购数量"),"preorder-open","secondary",storeId?`data-store="${esc(storeId)}"`:"data-action-placeholder disabled tabindex=\"-1\" aria-hidden=\"true\"")}</div></div>`;
    const filters = `<div class="settlement-toolbar">${(!client ? `<label class="settlement-filter"><span>${tx("门店")}</span><select class="input" id="settlement-store" ${ta("aria-label", "结算门店")}><option value="">${tx("全部门店")}</option>${stores.map(s=>`<option value="${esc(s.id)}" ${s.id===storeId?'selected':''}>${esc(s.name)}${(s.deletedAt ? tx("（已停用）") : '')}</option>`).join('')}</select></label>` : '')}<label class="settlement-filter"><span>${tx("配送月份")}</span><select class="input" id="settlement-month" ${ta("aria-label", "结算月份")}><option value="">${tx("全部月份")}</option>${months.map(month=>`<option value="${esc(month)}" ${month===ui.settlementMonth?'selected':''}>${esc(monthLabel(month))}</option>`).join('')}</select></label>${(!client&&model.state.orders.some(o=>o.isDemo) ? `<label class="settlement-demo"><input id="settlement-demo" type="checkbox" ${ui.settlementDemo?'checked':''}>${tx("含演示订单")}</label>` : '')}</div>`;
    const stats = `<div class="stat-grid settlement-metrics">${ctx.statCard('订单数',`${summary.count}<small>${tx("笔")}</small>`,'','clipboard')}${ctx.statCard('已送达',`${summary.delivered}<small>${tx("笔")}</small>`,'','truck')}${ctx.statCard('货品金额',money(summary.amount),summary.unpriced?tx('{0} 项单价待确认',[summary.unpriced]):tx('按订单保存单价'),'wallet')}${ctx.statCard('已送达金额',money(summary.deliveredAmount),tx('不含运费'),'check')}</div>`;
    const context = store ? `<div class="settlement-store-context">${storeAvatar(store)}<div><strong>${esc(store.name)}</strong><span>${esc((store.address || t("配送地址待填写")))}</span></div></div>` : '';
    const archive = (model.state.documents || []).filter(doc=>(!storeId||doc.storeId===storeId));
    const payableSummary=`<div class="settlement-payable-summary"><div><span>${tx('按日纳品书应收')}</span><strong>${price(summary.payableAmount)}</strong><span>${tx('取整差额')} ${price(summary.roundingDelta)}</span></div><p>${tx('按同店同配送日汇总，拆分单据分别取整')} · ${tx('旧单保留原金额')}</p></div>`;
    return heading + filters + stats + payableSummary + `<section class="section-card settlement-card">${context}<div class="section-header"><h2 class="section-title">${(monthly ? tx("月度汇总") : tx("订单明细"))}</h2><span class="settlement-result-count">${(monthly ? tx('{0} 条汇总',[monthlySettlement(rows).length]) : tx('{0} 笔订单',[rows.length]))}</span></div>${(!rows.length ? ctx.emptyState(tx('暂无订单'),tx(storeId?'此门店在所选月份暂无订单。':'选择其他月份或门店查看。'),'clipboard') : (monthly ? monthlyTable(rows) : orderTable(rows)))}</section>${(archive.length ? `<details class="settlement-archive"><summary>${tx("历史单据")} <span>${archive.length}</span></summary><div>${archive.map(doc=>`<button class="text-button" data-action="document-detail" data-id="${esc(doc.id)}">${esc(doc.customer)} · ${esc((doc.period || doc.date))} ${esc(doc.title)} ${icon('arrow')}</button>`).join('')}</div></details>` : '')}`;
  }
  function orderTable(rows) {
    return `<div class="table-scroll" tabindex="0"><div class="table-scroll-hint">${tx("↔ 左右滑动查看全部列")}</div><table class="settlement-table"><thead><tr><th>${tx("订单 / 门店")}</th><th>${tx("配送日期")}</th><th>${tx("状态")}</th><th>${tx("商品")}</th><th class="align-right">${tx("货品金额")}</th><th class="align-right">${tx("含税金额")}</th><th class="align-right">${tx("单据")}</th></tr></thead><tbody>${rows.map(record=>`<tr><td><button class="product-name-link" data-action="settlement-detail" data-id="${esc(record.id)}">${esc(record.id)}</button><span class="cell-secondary">${esc(record.store.name)}${(record.order.isDemo ? tx(" · 演示") : '')}</span></td><td>${esc(record.order.deliveryDate)}</td><td>${stateBadge(record.order)}</td><td>${tx("{0} 种", [record.lines.length])}</td><td class="align-right settlement-money">${money(record.amount)}${(record.unpriced ? `<span class="cell-secondary">${tx("{0} 项待确认", [record.unpriced])}</span>` : '')}</td><td class="align-right settlement-money">${price(record.gross)}</td><td class="settlement-actions">${button(tx("明细"),'settlement-detail','ghost',`data-id="${esc(record.id)}"`)}${button(tx('查看纳品书'),'order-pdf','secondary',`data-id="${esc(record.id)}" ${ta("aria-label","查看 {0} 纳品书",[record.id])}`,'download')}</td></tr>`).join('')}</tbody></table></div>`;
  }
  function monthlyTable(rows) {
    return `<div class="table-scroll" tabindex="0"><div class="table-scroll-hint">${tx("↔ 左右滑动查看全部列")}</div><table class="settlement-table"><thead><tr><th>${tx("门店")}</th><th>${tx("月份")}</th><th>${tx("订单")}</th><th>${tx("已送达")}</th><th class="align-right">${tx("货品金额")}</th><th class="align-right">${tx("含税金额")}</th><th class="align-right">${tx("按日纳品书应收")}</th><th></th></tr></thead><tbody>${monthlySettlement(rows).map(group=>`<tr><td><strong>${esc(group.store.name)}</strong></td><td>${group.month}</td><td>${tx("{0} 笔", [group.count])}</td><td>${tx("{0} 笔", [group.delivered])}</td><td class="align-right settlement-money">${money(group.amount)}${(group.unpriced ? `<span class="cell-secondary">${tx("{0} 项待确认", [group.unpriced])}</span>` : '')}</td><td class="align-right settlement-money">${price(group.gross)}</td><td class="align-right settlement-money">${price(group.payableAmount)}<span class="cell-secondary">${tx("取整差额")} ${price(group.roundingDelta)}</span></td><td class="align-right">${button(tx("查看订单"),'settlement-drilldown','ghost',`data-store="${esc(group.store.id)}" data-month="${group.month}"`,'arrow')}</td></tr>`).join('')}</tbody></table></div>`;
  }
  function recordFor(id) {
    const order = model.state.orders.find(order=>order.id===id);
    if (!order || (ui.role === 'client' && order.storeId !== activeStore().id)) throw new Error('无法查看该订单。');
    return orderSettlement(model,order,issuer());
  }
  function showDetail(id) {
    const record=recordFor(id), {order,store,lines}=record;
    const payableNotes=documentRecords(record,orderDocumentTemplate(order)).map(entry=>({...entry,...documentPayable(entry.record)}));
    const payableTotal=payableNotes.some(value=>value.payableAmount===null)?null:payableNotes.reduce((sum,value)=>sum+value.payableAmount,0);
    const roundingTotal=payableNotes.some(value=>value.roundingDelta===null)?null:roundAmount(payableNotes.reduce((sum,value)=>sum+value.roundingDelta,0));
    modal(tx("订单结算"),`<div class="document-detail settlement-detail"><div class="settlement-detail-header"><div><h3>${esc(store.name)}</h3><p>${esc((store.address || t("地址待填写")))}</p><p>${esc([store.contact,store.phone].filter(Boolean).join(' · '))}</p></div><div>${stateBadge(order)}<p>${esc(record.id)}</p><p>${tx("配送日期 {0}", [esc(order.deliveryDate)])}</p></div></div><div class="table-scroll"><table><thead><tr><th>${tx("商品 / 规格")}</th><th class="align-right">${tx("数量")}</th><th>${tx("单位")}</th><th class="align-right">${tx("单价")}</th><th class="align-right">${tx("金额")}</th></tr></thead><tbody>${lines.map(line=>`<tr><td>${esc(line.name)}<span class="cell-secondary">${esc(line.spec)}</span></td><td class="align-right">${line.qty}</td><td>${tx(line.unit)}</td><td class="align-right">${price(line.price)}</td><td class="align-right">${price(line.total)}</td></tr>`).join('')}</tbody></table></div><dl class="settlement-totals"><div><dt>${(record.unpriced ? tx("已知货品金额") : tx("货品金额"))}</dt><dd>${money(record.amount)}</dd></div><div><dt>${tx("税额")}</dt><dd>${price(record.tax)}</dd></div><div><dt>${tx("含税货品金额")}</dt><dd>${price(record.gross)}</dd></div><div><dt>${tx("运费")}</dt><dd>${(record.shipping===null ? tx("未录入") : money(record.shipping))}</dd></div><div><dt>${tx("纳品书应收合计")}</dt><dd>${price(payableTotal)}</dd></div><div><dt>${tx("取整差额")}</dt><dd>${price(roundingTotal)}</dd></div>${payableNotes.length>1?payableNotes.map(value=>`<div><dt>${tx("{0}纳品书应收",[t(value.label)])}</dt><dd>${price(value.payableAmount)}</dd></div>`).join(''):''}</dl>${(record.unpriced||record.taxUnknown ? `<p class="settlement-note">${(record.unpriced ? tx("{0} 项单价待确认。", [record.unpriced]) : '')}${(record.taxUnknown ? tx("税口径未确认的项目未计入含税合计。") : '')}</p>` : '')}${order.documentNote?`<div class="document-public-note"><strong>${tx("客户可见备注")}</strong><p>${esc(order.documentNote)}</p></div>`:""}</div>`,button(tx("关闭"),'close','secondary')+(ui.role==='admin'&&allowed(ctx.canEditDocumentNote)?button(tx("客户可见备注"),'document-note','secondary',`data-id="${esc(id)}"`):'')+button(tx("查看纳品书"),'order-pdf','primary',`data-id="${esc(id)}"`,'download'));
  }
  async function exportPDF(id, el) {
    const record=recordFor(id);
    return exportRecords(documentRecords(record,orderDocumentTemplate(record.order)),el,{open:true});
  }
  const pdfFilename=deliveryPDFFilename;
  async function recordsForPDF(records) {
    const needsProfile = records.some(record => !record.order.documentIssuer?.issuer?.registrationNumber?.trim());
    const profile = needsProfile && ctx.getDocumentProfile ? (await ctx.getDocumentProfile()).issuer : null;
    return records.map(record => ({
      ...record,
      issuer: issuerForReissue(record.order.documentIssuer?.issuer, profile || {...issuer(), ...record.issuer}),
    }));
  }
  async function exportRecord(record,el,_filename='',{open=true}={}) {
    if(record.recipientConflict)throw new Error('收货方资料不同，请逐笔查看纳品书。');
    if(record.issuerConflict)throw new Error('发行资料不同，请逐笔查看纳品书。');
    if(record.roundingPolicyConflict)throw new Error('原单取整规则不同，请逐笔查看纳品书。');
    if(ui.role==='client'&&record.store.id!==activeStore().id)throw new Error('无法查看该订单。');
    const original=el.innerHTML;
    el.disabled=true; setI18nText(el, () => t("生成中…"), "textContent");
    try {
      const {createOrderPDF}=await import('./order-pdf.js');
      const [resolved] = await recordsForPDF([record]);
      const bytes=await createOrderPDF(resolved);
      const file=pdfFile(pdfFilename(record),bytes);
      if(open){await (ctx.openPDFFile||openPDFFile)(file);return;}
      if(delivery.present([file]))return;
      ctx.download(file.name,bytes,'application/pdf');
      ctx.toast('PDF 已导出。');
    } finally { if(el.isConnected){el.disabled=false;el.innerHTML=original;} }
  }
  async function exportRecords(entries,el,{open=false}={}) {
    if(Array.isArray(entries)&&entries.some(({record})=>record.recipientConflict))throw new Error('收货方资料不同，请逐笔查看纳品书。');
    if(Array.isArray(entries)&&entries.some(({record})=>record.issuerConflict))throw new Error('发行资料不同，请逐笔查看纳品书。');
    if(Array.isArray(entries)&&entries.some(({record})=>record.roundingPolicyConflict))throw new Error('原单取整规则不同，请逐笔查看纳品书。');
    if(!Array.isArray(entries)||!entries.length||entries.length>2)throw new Error('无法查看该订单。');
    if(ui.role==='client'&&entries.some(({record})=>record.store.id!==activeStore().id))throw new Error('无法查看该订单。');
    if(entries.length===1)return exportRecord(entries[0].record,el,'',{open});
    const original=el.innerHTML;el.disabled=true;setI18nText(el,()=>t('生成中…'),'textContent');
    try {
      const {createOrderPDF}=await import('./order-pdf.js');
      const records = await recordsForPDF(entries.map(entry => entry.record));
      const files=Object.create(null),pdfs=[];
      // Build both documents before starting a single download. Mobile browsers
      // may block a second automatic download; partial generation downloads none.
      for(const [index, record] of records.entries()){
        const bytes=await createOrderPDF(record),file=pdfFile(pdfFilename(record),bytes);
        pdfs.push(file);
        const group=entries[index].kind==='beverages'?'beverages':entries[index].kind==='other'?'other':String(index+1);
        files[group+'/'+file.name]=bytes;
      }
      const record=entries[0].record,filename=safePDFFilename(pdfFilename(record)).replace(/\.pdf$/i,'.zip');
      if(open){
        // Split templates remain separate generated notes, opened together as
        // consecutive PDF pages without changing their amounts or rounding.
        const {PDFDocument}=await import('../../../public/vendor/pdf-engine.js');
        const combined=await PDFDocument.create();
        for(const file of pdfs){const source=await PDFDocument.load(new Uint8Array(await file.arrayBuffer()));for(const page of await combined.copyPages(source,source.getPageIndices()))combined.addPage(page);}
        const file=pdfFile(pdfFilename(record),await combined.save());await (ctx.openPDFFile||openPDFFile)(file);return;
      }
      const {zipSync}=await import('../../../public/vendor/zip-engine.js'),zip=zipSync(files,{level:0});
      if(delivery.present(pdfs,new File([zip],filename,{type:'application/zip'}),entries.map(entry=>entry.label)))return;
      ctx.download(filename,zip,'application/zip');ctx.toast('纳品书已导出。');
    }finally{if(el.isConnected){el.disabled=false;el.innerHTML=original;}}
  }
  async function printRecords(entries,el) {
    if(Array.isArray(entries)&&entries.some(({record})=>record.recipientConflict))throw new Error('收货方资料不同，请逐笔查看纳品书。');
    if(Array.isArray(entries)&&entries.some(({record})=>record.issuerConflict))throw new Error('发行资料不同，请逐笔查看纳品书。');
    if(Array.isArray(entries)&&entries.some(({record})=>record.roundingPolicyConflict))throw new Error('原单取整规则不同，请逐笔查看纳品书。');
    if(!Array.isArray(entries)||!entries.length||entries.length>2)throw new Error('无法查看该订单。');
    if(ui.role==='client'&&entries.some(({record})=>record.store.id!==activeStore().id))throw new Error('无法查看该订单。');
    const job=(ctx.openPrintWindow||openPDFPrintWindow)({filename:pdfFilename(entries[0].record)}),original=el.innerHTML;
    el.disabled=true;setI18nText(el,()=>t('生成中…'),'textContent');
    try{
      const {createOrderPDF}=await import('./order-pdf.js');
      const records = await recordsForPDF(entries.map(entry => entry.record));
      const pdfs=[];
      for(const record of records)pdfs.push(await createOrderPDF(record));
      await job.show(pdfs);
    }catch(error){job.fail(error);if(error.name!=='AbortError')throw error;}
    finally{if(el.isConnected){el.disabled=false;el.innerHTML=original;}}
  }
  async function showDocumentProfile() {
    if(ui.role!=='admin'||!allowed(ctx.canEditDocumentProfile))throw new Error('仅管理端负责人可以修改纳品书信息。');
    editingProfile=ctx.getDocumentProfile?await ctx.getDocumentProfile():{version:model.state.settings?.issuerVersion||0,issuer:issuer()};
    const fields=[['name','发行方名称',160],['registrationNumber','登録番号',14],['address','发行方地址',400],['phone','电话',80],['representative','代表者',120]];
    modal(tx('纳品书资料'),`<div class="document-profile-form">${fields.map(([name,label,max])=>`<div class="field ${name==='address'?'document-profile-wide':''}"><label for="document-issuer-${name}">${tx(label)}</label><input class="input" id="document-issuer-${name}" name="${name}" maxlength="${max}" value="${esc(editingProfile.issuer[name]||'')}" ${name==='name'?'required':''} ${name==='registrationNumber'?'inputmode="text" autocomplete="off"':''}></div>`).join('')}</div><p class="field-hint">${tx('登録番号须为 T 加 13 位数字；未确认时请留空。')}</p>`,button(tx('取消'),'close','secondary')+`<button type="submit" class="btn btn-primary">${tx('保存')}</button>`,'document-profile-form');
  }
  function showDocumentNote(id) {
    if(ui.role!=='admin'||!allowed(ctx.canEditDocumentNote))throw new Error('无权修改纳品书备注。');
    const {order,store}=recordFor(id);
    modal(tx('客户可见备注'),`<p class="modal-intro">${esc(store.name)} · ${esc(order.deliveryDate)}</p><input type="hidden" name="orderId" value="${esc(order.id)}"><input type="hidden" name="version" value="${esc(order.editVersion??0)}"><div class="field"><label for="document-note">${tx('纳品书备注')}</label><textarea class="input" id="document-note" name="documentNote" rows="5" maxlength="1000">${esc(order.documentNote||'')}</textarea><p class="field-hint">${tx('此备注会显示给客户，余额等内容由填写人核对。')}</p></div>`,button(tx('取消'),'close','secondary')+`<button type="submit" class="btn btn-primary">${tx('保存备注')}</button>`,'document-note-form');
  }
  async function handleSubmit(form) {
    if(!['document-profile-form','document-note-form'].includes(form.id))return false;
    const data=Object.fromEntries(new FormData(form)),submit=form.querySelector('[type="submit"]');
    if(form.dataset.documentSaving==='1')return true;
    form.dataset.documentSaving='1';
    if(submit)submit.disabled=true;
    try{
      if(form.id==='document-profile-form'){
        if(ui.role!=='admin'||!allowed(ctx.canEditDocumentProfile)||!ctx.saveDocumentProfile||!editingProfile)throw new Error('仅管理端负责人可以修改纳品书信息。');
        const registrationNumber=String(data.registrationNumber||'').normalize('NFKC').trim().toUpperCase();
        if(registrationNumber&&!/^T\d{13}$/.test(registrationNumber))throw new Error('登録番号须为 T 加 13 位数字；未确认时请留空。');
        const value={...editingProfile.issuer,...data,registrationNumber};
        const saved=await ctx.saveDocumentProfile({version:editingProfile.version,issuer:value});
        editingProfile=saved;ctx.closeOverlay?.();ctx.toast('纳品书资料已保存。');
      }else{
        if(ui.role!=='admin'||!allowed(ctx.canEditDocumentNote)||!ctx.saveDocumentNote)throw new Error('无权修改纳品书备注。');
        const note=String(data.documentNote||'').replace(/\r\n?/g,'\n');
        if(note.length>1000)throw new Error('纳品书备注最多 1000 字。');
        await ctx.saveDocumentNote(data.orderId,note,Number(data.version));
        ctx.closeOverlay?.();ctx.render();ctx.toast('纳品书备注已保存。');
      }
      return true;
    }finally{delete form.dataset.documentSaving;if(submit?.isConnected)submit.disabled=false;}
  }
  async function handleAction(action,el) {
    if(action.startsWith('file-delivery-'))return delivery.handleAction(action,el);
    if(action==='document-profile'){await showDocumentProfile();return true;}
    if(action==='document-note'){showDocumentNote(el.dataset.id);return true;}
    if(action==='store-settlement') {
      if(ui.role!=='admin')throw new Error('仅管理员可访问门店结算。');
      ui.settlementStore=el.dataset.id;ui.settlementMonth='';ui.settlementView='orders';ui.settlementDemo=el.dataset.demo==='1';
      ctx.nav('documents','store-settlement');updateURL();return true;
    }
    if(action==='settlement-tab') {ui.settlementView=el.dataset.tab==='monthly'?'monthly':'orders';updateURL();ctx.render();return true;}
    if(action==='settlement-drilldown') {if(ui.role==='client'&&el.dataset.store!==activeStore().id)throw new Error('无权查看。');ui.settlementStore=el.dataset.store;ui.settlementMonth=el.dataset.month;ui.settlementView='orders';updateURL();ctx.render();return true;}
    if(action==='settlement-detail') {showDetail(el.dataset.id);return true;}
    if(action==='order-pdf') {await exportPDF(el.dataset.id,el);return true;}
    return false;
  }
  function handleChange(input) {
    if(!['settlement-store','settlement-month','settlement-demo'].includes(input.id))return false;
    if(input.id==='settlement-store') {if(ui.role!=='admin')throw new Error('无权切换门店。');ui.settlementStore=input.value;}
    if(input.id==='settlement-month')ui.settlementMonth=input.value;
    if(input.id==='settlement-demo')ui.settlementDemo=input.checked;
    updateURL();ctx.render();return true;
  }
  return {page,handleAction,handleChange,handleSubmit,showDocumentNote,exportRecord,exportRecords,printRecords};
}
