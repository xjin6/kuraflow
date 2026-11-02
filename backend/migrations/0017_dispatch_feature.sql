-- An absent row is disabled. Existing tenant features and business records stay intact.
CREATE TABLE IF NOT EXISTS tenant_dispatch_features (
  tenant_id TEXT PRIMARY KEY REFERENCES tenants(id),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
  updated_at TEXT NOT NULL
);
