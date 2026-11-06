import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile,readdir} from 'node:fs/promises';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';

const migrations=new URL('../../backend/migrations/',import.meta.url);
const statements=sql=>sql.replace(/--[^\n]*/g,'').split(';').map(part=>part.trim()).filter(Boolean);
const cancellationStatements=statements(await readFile(new URL('0018_cancelled_orders.sql',migrations),'utf8'));
async function fixture(t){
  const runtime=new Miniflare(convertV4MiniflareOptions({workers:[{name:'cancelled-order-migration-test',modules:true,script:'export default {fetch(){return new Response("ok")}}',compatibilityDate:'2026-10-08',d1Databases:{DB:crypto.randomUUID()}}]}));
  t.after(()=>runtime.dispose());const db=await runtime.getD1Database('DB');
  for(const name of (await readdir(migrations)).filter(name=>name.endsWith('.sql')&&name<'0018_cancelled_orders.sql').sort()){
    await db.exec((await readFile(new URL(name,migrations),'utf8')).replace(/--[^\n]*/g,'').replace(/\s+/g,' '));
  }
  await db.prepare('INSERT INTO tenants(id,name,core_json,revision,created_at) VALUES(?,?,?,?,?)').bind('migration-test','迁移测试厨房',JSON.stringify({stores:[{id:'store-one',name:'测试门店一'},{id:'store-two',name:'测试门店二'}],inventory:{'product-a':20}}),19,'2026-11-01T00:00:00Z').run();
  for(const [rowid,id,store,stage]of [[7,'history-seven','store-one','delivered'],[31,'history-thirty-one','store-two','pending']]){
    const data={id,storeId:store,stage,date:'2026-11-01',deliveryDate:'2026-11-07',items:[{productId:'product-a',productName:'原始测试商品',qty:1.125,unit:'KG',perBase:.5,price:123.45,taxBasis:'exclusive',taxRate:.08}],note:'原始历史资料\n不可丢失',shipping:120,shippingTax:12};
    await db.prepare('INSERT INTO orders(rowid,tenant_id,id,store_id,stage,data_json,created_at) VALUES(?,?,?,?,?,?,?)').bind(rowid,'migration-test',id,store,stage,JSON.stringify(data),'2026-11-01T01:00:00Z').run();
  }
  const rows=async()=> (await db.prepare('SELECT rowid,tenant_id,id,store_id,stage,data_json,created_at FROM orders ORDER BY rowid').all()).results;
  const indexes=async()=> (await db.prepare("SELECT name FROM sqlite_schema WHERE type='index' AND tbl_name='orders' ORDER BY name").all()).results.map(row=>row.name);
  const columns=async name=>(await db.prepare(`PRAGMA index_xinfo('${name}')`).all()).results.map(({seqno,cid,name,desc,key})=>({seqno,cid,name,desc,key}));
  const before=await rows(),beforeIndexes=await indexes(),beforeColumns=Object.fromEntries(await Promise.all(['orders_tenant_stage_date','orders_tenant_store_date'].map(async name=>[name,await columns(name)])));
  return {db,rows,indexes,columns,before,beforeIndexes,beforeColumns};
}

test('cancellation migration preserves exact historical rows, cursors and indexes while extending the status constraint',async t=>{
  const h=await fixture(t);await h.db.batch(cancellationStatements.map(sql=>h.db.prepare(sql)));
  assert.deepEqual(await h.rows(),h.before);
  assert.deepEqual(await h.indexes(),h.beforeIndexes);
  for(const [name,columns]of Object.entries(h.beforeColumns))assert.deepEqual(await h.columns(name),columns);
  assert.deepEqual((await h.db.prepare('SELECT rowid,id FROM orders WHERE rowid>? ORDER BY rowid').bind(7).all()).results,[{rowid:31,id:'history-thirty-one'}]);
  const insert=stage=>h.db.prepare('INSERT INTO orders(tenant_id,id,store_id,stage,data_json,created_at) VALUES(?,?,?,?,?,?)').bind('migration-test','new-'+stage,'store-one',stage,JSON.stringify({id:'new-'+stage,stage,items:[]}),'2026-11-06T01:00:00Z').run();
  await insert('cancelled');
  await assert.rejects(insert('invalid-stage'),/CHECK constraint/);
  assert.deepEqual((await h.rows()).filter(row=>row.rowid===7||row.rowid===31),h.before);
  assert.equal((await h.db.prepare('SELECT revision FROM tenants WHERE id=?').bind('migration-test').first()).revision,19);
  assert.equal(await h.db.prepare("SELECT name FROM sqlite_schema WHERE name='orders_with_cancellation'").first(),null);
});

test('a failed D1 migration batch restores the original table and source data even after DROP TABLE ran',async t=>{
  const h=await fixture(t),drop=cancellationStatements.findIndex(sql=>/^DROP TABLE orders$/i.test(sql));assert.ok(drop>=0);
  const injected=[...cancellationStatements.slice(0,drop+1),"INSERT INTO business_write_assertion(id,ok) VALUES('migration-intentional-failure',0)",...cancellationStatements.slice(drop+1)];
  await assert.rejects(h.db.batch(injected.map(sql=>h.db.prepare(sql))),/business_revision_conflict|CHECK constraint/);
  assert.deepEqual(await h.rows(),h.before);assert.deepEqual(await h.indexes(),h.beforeIndexes);
  for(const [name,columns]of Object.entries(h.beforeColumns))assert.deepEqual(await h.columns(name),columns);
  const schema=await h.db.prepare("SELECT sql FROM sqlite_schema WHERE name='orders'").first();assert.doesNotMatch(schema.sql,/cancelled/);
  assert.equal(await h.db.prepare("SELECT name FROM sqlite_schema WHERE name='orders_with_cancellation'").first(),null);
  await assert.rejects(h.db.prepare('INSERT INTO orders(tenant_id,id,store_id,stage,data_json,created_at) VALUES(?,?,?,?,?,?)').bind('migration-test','still-not-cancelled','store-one','cancelled','{}','2026-11-06T01:00:00Z').run(),/CHECK constraint/);
  await h.db.prepare('INSERT INTO orders(tenant_id,id,store_id,stage,data_json,created_at) VALUES(?,?,?,?,?,?)').bind('migration-test','still-pending','store-one','pending','{}','2026-11-06T01:00:00Z').run();
  assert.deepEqual((await h.rows()).filter(row=>row.rowid===7||row.rowid===31),h.before);
});
