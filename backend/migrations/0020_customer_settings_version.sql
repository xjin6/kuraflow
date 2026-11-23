-- Independent customer settings CAS; keep this migration repeatable locally.
-- Account credential versions and tenant business revisions are unchanged.
CREATE TABLE IF NOT EXISTS organization_settings_versions (
  tenant_id TEXT PRIMARY KEY REFERENCES organizations(tenant_id),
  version INTEGER NOT NULL DEFAULT 0 CHECK(version >= 0)
);
