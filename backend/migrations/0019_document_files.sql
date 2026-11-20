-- Authenticated temporary PDFs. Kept separate from the public image API and
-- business documents: upload/view/expiry never alters an order or settlement.
CREATE TABLE IF NOT EXISTS document_files (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  user_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('admin','store')),
  store_id TEXT NOT NULL,
  object_key TEXT NOT NULL UNIQUE,
  filename TEXT NOT NULL,
  bytes INTEGER NOT NULL CHECK(bytes>0 AND bytes<=8388608),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  ready INTEGER NOT NULL DEFAULT 0 CHECK(ready IN (0,1))
);
CREATE INDEX IF NOT EXISTS document_files_scope ON document_files(tenant_id,user_id,role,expires_at);
CREATE INDEX IF NOT EXISTS document_files_expiry ON document_files(expires_at);
CREATE TABLE IF NOT EXISTS document_file_assertions (
  id TEXT PRIMARY KEY,
  ok INTEGER NOT NULL CONSTRAINT document_file_capacity CHECK(ok=1)
);
