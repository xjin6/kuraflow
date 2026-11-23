import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PDFArray, PDFDocument, PDFName, decodePDFRawStream } from 'pdf-lib';
import { createOrderPDF } from '../../src/features/settlement/order-pdf.js';
import { orderSettlement } from '../../src/shared/settlement-data.js';
import { dailyOrderSummary } from '../../src/shared/daily-orders.js';

const [fontBytes, serifFontBytes] = await Promise.all([
  readFile(new URL('../../public/fonts/KuraflowDocumentSans.ttf', import.meta.url)),
  readFile(new URL('../../public/fonts/KuraflowDocumentSerif.ttf', import.meta.url)),
]);
const pdfOptions = { fontBytes, serifFontBytes, issuedDate: '2026-10-19' };
const sealUrl = '/api/images/00000000-0000-4000-8000-000000000001';
// A synthetic 1 px image; no real document or company seal is checked into tests.
const syntheticPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aV6kAAAAASUVORK5CYII=', 'base64');

function makeRecord(items, { order = {}, issuer = {}, store = {} } = {}) {
  const model = {
    getStore: () => ({ id: 'test-store', name: '納品先テスト', ...store }),
    getProduct: () => ({ name: '現在の商品名', price: 98765, taxRate: 0.1, unit: '箱', spec: '現在の規格' }),
  };
  return orderSettlement(model, {
    id: 'PDF-TEST-001', storeId: 'test-store', deliveryDate: '2026-10-17', stage: 'delivered',
    shipping: 0, shippingTax: 0, items, ...order,
  }, { name: '発行者テスト', address: 'テスト住所', phone: '000-0000-0000', representative: '担当者テスト', ...issuer });
}

const item = (overrides = {}) => ({
  productId: 'test-product', productName: '注文時の商品', spec: '注文時の規格', unit: '個',
  qty: 2, price: 125, taxBasis: 'exclusive', taxRate: 0.08, ...overrides,
});

// Read actual embedded text from the generated PDF, using the font's ToUnicode
// map. This validates emitted content without installing a second PDF runtime.
async function inspectPdf(bytes) {
  const doc = await PDFDocument.load(bytes);
  const decodedFontMaps = new Map();
  const pages = doc.getPages().map(page => {
    const fonts = page.node.Resources().lookup(PDFName.of('Font'));
    const fontMaps = new Map();
    for (const [name, reference] of fonts.entries()) {
      if (decodedFontMaps.has(reference.toString())) {
        fontMaps.set(name.toString(), decodedFontMaps.get(reference.toString()));
        continue;
      }
      const font = doc.context.lookup(reference);
      const cmap = Buffer.from(decodePDFRawStream(font.lookup(PDFName.of('ToUnicode'))).decode()).toString();
      const unicode = new Map();
      for (const section of cmap.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
        for (const pair of section[1].matchAll(/<([\da-f]+)>\s*<([\da-f]+)>/gi)) {
          const value = pair[2].match(/.{4}/g).map(code => String.fromCharCode(parseInt(code, 16))).join('');
          unicode.set(pair[1].toUpperCase(), value);
        }
      }
      decodedFontMaps.set(reference.toString(), unicode);
      fontMaps.set(name.toString(), unicode);
    }
    const contents = page.node.Contents();
    const streams = contents instanceof PDFArray ? contents.asArray() : [contents];
    const runs = [];
    for (const stream of streams) {
      const body = Buffer.from(decodePDFRawStream(doc.context.lookup(stream)).decode()).toString();
      for (const block of body.matchAll(/\bBT\b([\s\S]*?)\bET\b/g)) {
        const fontName = block[1].match(/(\/[^\s]+)\s+[\d.]+\s+Tf/)?.[1];
        const mapping = fontMaps.get(fontName);
        assert.ok(mapping, 'every text run has an embedded Unicode mapping');
        for (const value of block[1].matchAll(/<([\da-f]+)>\s*Tj/gi)) {
          const decoded = value[1].match(/.{4}/g).map(code => {
            assert.ok(mapping.has(code.toUpperCase()), `glyph ${code} is readable`);
            return mapping.get(code.toUpperCase());
          }).join('');
          runs.push(decoded);
        }
      }
    }
    return { ...page.getSize(), runs, text: runs.join('\n'), images: page.node.Resources().lookup(PDFName.of('XObject'))?.entries().length || 0 };
  });
  return { doc, pages, runs: pages.flatMap(page => page.runs), text: pages.map(page => page.text).join('\n') };
}

test('delivery PDF uses the approved landscape page and stored order values without a default seal', async t => {
  t.mock.method(globalThis, 'fetch', async () => assert.fail('unconfigured seal must not make a network request'));
  const record = makeRecord([item()]);
  const before = structuredClone(record);
  const pdf = await inspectPdf(await createOrderPDF(record, pdfOptions));
  assert.equal(pdf.pages.length, 1);
  assert.equal(pdf.pages[0].width, 841.68);
  assert.equal(pdf.pages[0].height, 595.44);
  assert.equal(pdf.pages[0].images, 0);
  assert.match(pdf.text, /納品先テスト御中/);
  assert.match(pdf.text, /発行者テスト/);
  assert.match(pdf.text, /発行日：2026\/10\/19/);
  assert.match(pdf.text, /注文時の商品 注文時の規格/);
  assert.ok(pdf.runs.includes('個'));
  assert.ok(pdf.runs.includes('125'));
  assert.ok(pdf.runs.includes('250'));
  assert.ok(pdf.runs.includes('20'));
  assert.match(pdf.text, /¥270 -/);
  assert.match(pdf.text, /消費税（8%）/);
  assert.match(pdf.text, /税込合計/);
  assert.doesNotMatch(pdf.text, /税区分未確認/);
  assert.doesNotMatch(pdf.text, /現在の商品名|現在の規格|98765/);
  assert.deepEqual(record, before, 'export does not mutate historical order data');
});

test('daily PDF shows the delivery day, combined KG quantity and exact saved totals with source IDs in metadata',async()=>{
 const model={getStore:id=>({id,name:'合并演示门店'}),getProduct:()=>({})};
 const orders=[.125,.25].map((qty,index)=>({id:'SOURCE-'+index,storeId:'s1',deliveryDate:'2026-10-30',stage:'delivered',shipping:0,shippingTax:0,items:[item({qty,unit:'KG',price:100,perBase:1})]}));
 const record=dailyOrderSummary(model,orders,{name:'演示厨房'}),before=structuredClone(orders);
 const pdf=await inspectPdf(await createOrderPDF(record,pdfOptions));
 assert.equal(pdf.pages.length,1);assert.match(pdf.text,/納品日：2026\/10\/30 \/ 2件合算/);assert.ok(pdf.runs.includes('0.375'));assert.ok(pdf.runs.includes('37.5'));assert.match(pdf.text,/¥40.5 -/);
 assert.match(pdf.doc.getSubject(),/SOURCE-0, SOURCE-1/);assert.doesNotMatch(pdf.text,/SOURCE-0|SOURCE-1/);assert.deepEqual(orders,before);
});

test('multipage export preserves all rows and an oversized name without duplicating its quantity', async () => {
  const longName = '長'.repeat(1500) + '末尾確認';
  const items = Array.from({ length: 35 }, (_, index) => item({ productName: `明細番号${String(index + 1).padStart(3, '0')}`, spec: '' }));
  items.splice(7, 0, item({ productName: longName, spec: '', qty: 37.13, price: 3.17, unit: '特別単位' }));
  const pdf = await inspectPdf(await createOrderPDF(makeRecord(items), pdfOptions));
  assert.ok(pdf.pages.length > 3);
  assert.doesNotMatch(pdf.text, /PDF-TEST-001/, 'the order identifier is omitted from the visible footer');
  assert.match(pdf.doc.getSubject(), /PDF-TEST-001/, 'order identification remains in document metadata');
  for (const page of pdf.pages) assert.deepEqual([page.width, page.height], [841.68, 595.44]);
  for (let index = 1; index <= 35; index++) {
    const name = `明細番号${String(index).padStart(3, '0')}`;
    assert.equal(pdf.text.split(name).length - 1, 1, `${name} appears exactly once`);
  }
  assert.equal([...pdf.text].filter(char => char === '長').length, 1500);
  assert.match(pdf.text, /末尾確認/);
  assert.equal(pdf.runs.filter(value => value === '37.13').length, 1);
  assert.equal(pdf.runs.filter(value => value === '特別単位').length, 1);
  assert.equal(pdf.runs.filter(value => value === '税込合計').length, 1);
  assert.match(pdf.pages.at(-1).text, new RegExp(`${pdf.pages.length} / ${pdf.pages.length}`));
});

test('unknown price and tax remain explicitly unknown in emitted totals', async () => {
  const record = makeRecord([item({ price: null }), item({ productName: '税区分未確認の商品', price: 50, taxBasis: 'unspecified', taxRate: null })], { order: { shipping: null, shippingTax: null } });
  assert.equal(record.unpriced, 1);
  assert.equal(record.taxUnknown, 2);
  assert.equal(record.amount, 100);
  assert.equal(record.tax, null);
  assert.equal(record.gross, null);
  const pdf = await inspectPdf(await createOrderPDF(record, pdfOptions));
  assert.ok(pdf.runs.filter(value => value === '未確定').length >= 5);
  assert.match(pdf.text, /確認済み小計/);
  assert.match(pdf.text, /単価未確定の明細は小計に含めていません/);
  assert.match(pdf.text, /税区分未確認/);
  assert.doesNotMatch(pdf.text, /運賃未確認/);
  assert.doesNotMatch(pdf.text, /¥0 -/);
});
test('one unknown tax line cannot hide confirmed 8 percent tax on other lines',async()=>{
 const record=makeRecord([item({qty:1,price:100}),item({productName:'税率未設定テスト',qty:1,price:50,taxBasis:'unspecified',taxRate:null})]);
 const pdf=await inspectPdf(await createOrderPDF(record,pdfOptions));
 assert.match(pdf.text,/消費税（8%・確認済）/);assert.ok(pdf.runs.includes('8'));
 assert.match(pdf.text,/税率未設定テスト 注文時の規格（税区分未確認）/);
 assert.equal(record.gross,null);assert.match(pdf.text,/税込合計/);assert.match(pdf.text,/未確定/);
 assert.doesNotMatch(pdf.text,/¥162 -/,'missing tax must not silently inherit 8 percent');
});

test('inclusive and mixed taxes preserve the settlement arithmetic in the PDF', async () => {
  const inclusive = makeRecord([item({ qty: 2, price: 108, taxBasis: 'inclusive' })]);
  assert.equal(inclusive.net, 200);
  assert.equal(inclusive.tax, 16);
  assert.equal(inclusive.gross, 216);
  const includedPdf = await inspectPdf(await createOrderPDF(inclusive, pdfOptions));
  assert.match(includedPdf.text, /小計（税込）/);
  assert.match(includedPdf.text, /内消費税（8%）/);
  assert.match(includedPdf.text, /¥216 -/);
  assert.doesNotMatch(includedPdf.text, /¥232 -/);

  const mixed = makeRecord([
    item({ qty: 1, price: 108, taxBasis: 'inclusive' }),
    item({ productName: '税別商品', qty: 1, price: 100, taxBasis: 'exclusive', taxRate: 0.1 }),
  ], { order: { shipping: 50, shippingTax: 5 } });
  assert.deepEqual([mixed.net, mixed.tax, mixed.gross], [200, 18, 218]);
  const mixedPdf = await inspectPdf(await createOrderPDF(mixed, pdfOptions));
  assert.match(mixedPdf.text, /消費税（8%）/);
  assert.match(mixedPdf.text, /消費税（10%）/);
  assert.match(mixedPdf.text, /運賃消費税/);
  assert.match(mixedPdf.text, /¥273 -/);
  assert.match(mixedPdf.text, /消費税を控除して小計を計算/);
});

test('an empty order exports an explicit empty detail grid', async () => {
  const pdf = await inspectPdf(await createOrderPDF(makeRecord([]), pdfOptions));
  assert.equal(pdf.pages.length, 1);
  assert.match(pdf.text, /明細なし/);
  assert.match(pdf.text, /税込合計/);
});

test('a configured seal must be a same-origin protected image path', async t => {
  let fetched = false;
  t.mock.method(globalThis, 'fetch', async () => { fetched = true; assert.fail('invalid seal URL cannot be fetched'); });
  for (const url of ['https://example.invalid/seal.png', '//example.invalid/seal.png', '/public/seal.png', `${sealUrl}?token=private`]) {
    await assert.rejects(createOrderPDF(makeRecord([item()], { issuer: { sealUrl: url } }), pdfOptions), /公章地址无效/);
  }
  assert.equal(fetched, false);
});

test('a missing configured seal stops export rather than silently omitting it', async t => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => { requests.push({ url, options }); return new Response(null, { status: 404 }); });
  await assert.rejects(createOrderPDF(makeRecord([item()], { issuer: { sealUrl } }), pdfOptions), /公章加载失败/);
  assert.equal(requests.length,1);assert.equal(requests[0].url,sealUrl);assert.equal(requests[0].options.credentials,'same-origin');assert.equal(requests[0].options.cache,'no-store');assert.ok(requests[0].options.signal instanceof AbortSignal);
});

test('an authorized synthetic seal is embedded; oversized or corrupt image responses fail', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(syntheticPng));
  const record = makeRecord([item()], { issuer: { sealUrl } });
  const pdf = await inspectPdf(await createOrderPDF(record, pdfOptions));
  assert.equal(pdf.pages[0].images, 1);
  globalThis.fetch.mock.mockImplementation(async () => new Response(new Uint8Array(204801)));
  await assert.rejects(createOrderPDF(record, pdfOptions), /公章文件过大/);
  globalThis.fetch.mock.mockImplementation(async () => new Response('not an image'));
  await assert.rejects(createOrderPDF(record, pdfOptions), /公章文件无法读取/);
});

test('the issuer lines share a left edge and the seal is centered beside the populated lines', async () => {
  const { getDocument, OPS, Util } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const issuer = {
    name: 'テスト株式会社', address: '東京都見本町二丁目', phone: '000-0000-0000',
    representative: '担当者', registrationNumber: 'T0000000000000',
  };

  for (const details of [issuer, { ...issuer, address: '', phone: '', representative: '' }]) {
    const bytes = await createOrderPDF(makeRecord([item()], { issuer: details }), { ...pdfOptions, sealBytes: syntheticPng });
    const task = getDocument({ data: bytes, disableFontFace: true, useSystemFonts: true });
    try {
      const page = await (await task.promise).getPage(1);
      const { items, styles } = await page.getTextContent();
      const expected = [
        details.name, details.address, details.phone && '電話：' + details.phone,
        details.representative && '代表取締役：' + details.representative,
        '登録番号：' + details.registrationNumber,
      ].filter(Boolean);
      const lines = expected.map(label => {
        const line = items.find(entry => entry.str === label);
        assert.ok(line, label);
        return line;
      });
      const first = lines[0], last = lines.at(-1);
      for (const [index, line] of lines.entries()) {
        assert.ok(Math.abs(line.transform[4] - first.transform[4]) < 0.5, 'consistent left inset');
        if (index > 0) {
          const step = lines[index - 1].transform[5] - line.transform[5];
          assert.ok(step >= line.height && step <= 2 * line.height, 'one compact row per populated field');
        }
      }

      // Read the final image rectangle in PDF user space, including every
      // graphics transform active at the draw-image operation.
      const { fnArray, argsArray } = await page.getOperatorList();
      let transform = [1, 0, 0, 1, 0, 0];
      const stack = [], images = [];
      for (const [index, op] of fnArray.entries()) {
        if (op === OPS.save) stack.push(transform);
        if (op === OPS.restore) transform = stack.pop();
        if (op === OPS.transform) transform = Util.transform(transform, argsArray[index]);
        if (op === OPS.paintImageXObject) images.push(transform);
      }
      assert.equal(images.length, 1);
      const [width, , , height, left, bottom] = images[0];
      assert.ok(Math.abs(width - height) < 0.5, 'the square seal keeps its aspect ratio');
      assert.ok(lines.every(line => line.transform[4] + line.width < left), 'text clears the seal');
      const topOfText = first.transform[5] + first.height * styles[first.fontName].ascent;
      const bottomOfText = last.transform[5] + last.height * styles[last.fontName].descent;
      assert.ok(Math.abs(bottom + height / 2 - (topOfText + bottomOfText) / 2) < 3,
        'the seal is vertically centered against the visible text block');
    } finally {
      await task.destroy();
    }
  }
});

test('daily notes keep partially known freight within the totals and the final receivable unconfirmed', async () => {
  const model = { getStore: id => ({ id, name: '納品先テスト' }), getProduct: () => ({}) };
  const orders = [53, null].map((shipping, index) => ({
    id: 'partial-freight-' + index, storeId: 's1', deliveryDate: '2026-11-23', stage: 'delivered',
    shipping, shippingTax: index === 0 ? 5.3 : null, items: [item()],
  }));
  const group = dailyOrderSummary(model, orders, { name: '発行者テスト' });
  const pdf = await inspectPdf(await createOrderPDF(group, pdfOptions));
  assert.doesNotMatch(pdf.text, /登録済み運賃|（未確定分あり）/);
  assert.match(pdf.text, /運賃（確認済み分）\n53\b/);
  assert.match(pdf.text, /総合計\n未確定/);
});

test('explicit whole-line shortages are absent from PDF content and taxes; free-text shortages remain',async()=>{
 const record=makeRecord([item({productId:'missing',productName:'欠品除外テスト',shortageExcluded:true,price:9999}),item({productId:'deliver',productName:'配送対象テスト',packingNote:'缺货待补',price:100})]);
 assert.equal(record.lines.length,1);assert.equal(record.amount,200);assert.equal(record.tax,16);assert.equal(record.gross,216);
 const pdf=await inspectPdf(await createOrderPDF(record,pdfOptions));assert.doesNotMatch(pdf.text,/欠品除外テスト|9,999|9999/);assert.match(pdf.text,/配送対象テスト/);assert.equal(record.order.items[0].qty,2);
});


test('registration and explicit multiline public remarks appear without leaking internal notes',async()=>{
 const note='首行客户说明\n第二行待确认\n'+('长备注内容'.repeat(160));
 const record=makeRecord([item({packingNote:'内部库房操作不公开'})],{issuer:{registrationNumber:'T1234567890123'},order:{documentNote:note,packingNote:'内部整单配货不公开',shipping:null,shippingTax:null}});
 const pdf=await inspectPdf(await createOrderPDF(record,pdfOptions));
 assert.match(pdf.text,/登録番号：T1234567890123/);assert.match(pdf.text,/首行客户说明/);assert.match(pdf.text,/第二行待确认/);assert.equal([...pdf.text].filter(c=>c==='长').length,160);assert.doesNotMatch(pdf.text,/内部库房|内部整单|運賃未確認/);assert.ok(pdf.pages.length>1);
 const blank=await inspectPdf(await createOrderPDF(makeRecord([item()]),pdfOptions));assert.doesNotMatch(blank.text,/登録番号|納品書備考/);
});

test('the customer PDF rounds only its final total without printing a separate adjustment row', async () => {
  const record = makeRecord([item({qty:1, price:100.5, taxRate:0})], {
    order: {documentRoundingPolicy:'jpy-document-half-up-v1'},
  });
  const pdf = await inspectPdf(await createOrderPDF(record, pdfOptions));
  assert.match(pdf.text, /¥101 -/);
  assert.deepEqual(pdf.runs.slice(pdf.runs.lastIndexOf('小計')), ['小計','100.5','消費税（0%）','0','税込合計','101']);
  assert.doesNotMatch(pdf.text, /端数調整/);
  assert.equal(record.lines[0].price, 100.5);
  assert.equal(record.lines[0].total, 100.5);
});


test('historical PDF re-export retains its exact final amount without opting into a rounding policy',async()=>{
 const record=makeRecord([item({qty:1,price:100.5,taxRate:0})]);const before=structuredClone(record);
 const pdf=await inspectPdf(await createOrderPDF(record,pdfOptions));assert.match(pdf.text,/¥100.5 -/);assert.doesNotMatch(pdf.text,/端数調整/);assert.deepEqual(record,before);
});

test('mixed historical and new rounding policies cannot be rendered as one PDF',async()=>{
 const record=makeRecord([item()]);record.roundingPolicyConflict=true;await assert.rejects(createOrderPDF(record,pdfOptions),/原单取整规则不同/);
});

test('new decimal-policy PDFs fix midpoint receivables while historical v1 PDFs keep their saved calculation policy',async()=>{
 for(const [policy,amount,payable]of [['jpy-document-half-up-v2','265.28','287'],['jpy-document-half-up-v1','265.27','286']]){
  const record=makeRecord([item({unit:'KG',qty:2.5,price:106.11,taxBasis:'exclusive',taxRate:.08})],{order:{documentRoundingPolicy:policy}});
  const pdf=await inspectPdf(await createOrderPDF(record,pdfOptions));
  assert.deepEqual(pdf.runs.slice(pdf.runs.lastIndexOf('小計')),['小計',amount,'消費税（8%）','21.22','税込合計',payable]);assert.match(pdf.text,new RegExp('¥'+payable+' -'));
 }
});

test('recipient snapshots keep the original shop on reissued PDFs after directory changes',async()=>{
 const order={documentRecipient:{version:1,store:{name:'OLD SHOP',address:'Old address',contact:'Original person',phone:'000-0000'}}};
 const before=makeRecord([item()],{order,store:{name:'OLD SHOP',address:'Old address'}}),after=makeRecord([item()],{order,store:{name:'NEW SHOP',address:'New address'}});
 for(const record of [before,after]){const pdf=await inspectPdf(await createOrderPDF(record,pdfOptions));assert.match(pdf.text,/OLD SHOP/);assert.doesNotMatch(pdf.text,/NEW SHOP/);assert.equal(record.store.address,'Old address');}
 const conflicting={...after,recipientConflict:true};await assert.rejects(createOrderPDF(conflicting,pdfOptions),/收货方资料不同/);
});
