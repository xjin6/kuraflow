-- Extend the status constraint without changing any saved order or history cursor.
-- Apply once through the migration ledger; D1 applies a migration transactionally.
CREATE TABLE orders_with_cancellation (
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  id TEXT NOT NULL,
  store_id TEXT NOT NULL,
  stage TEXT NOT NULL CHECK (stage IN ('pending','packing','ready','delivering','delivered','cancelled')),
  data_json TEXT NOT NULL CHECK (json_valid(data_json)),
  created_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id,id)
);
INSERT INTO orders_with_cancellation(rowid,tenant_id,id,store_id,stage,data_json,created_at)
  SELECT rowid,tenant_id,id,store_id,stage,data_json,created_at FROM orders;
DROP TABLE orders;
ALTER TABLE orders_with_cancellation RENAME TO orders;
CREATE INDEX orders_tenant_stage_date ON orders(tenant_id,stage,created_at DESC);
CREATE INDEX orders_tenant_store_date ON orders(tenant_id,store_id,created_at DESC);
