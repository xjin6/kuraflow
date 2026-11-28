-- Web Push endpoints are bearer capabilities. Keep them private, bind every
-- subscription to the authenticated account session, and never expose them
-- through business-state APIs.
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  endpoint_hash TEXT NOT NULL UNIQUE,
  endpoint TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  expiration_time INTEGER,
  device_id TEXT NOT NULL,
  locale TEXT NOT NULL DEFAULT 'zh-CN' CHECK(locale IN ('zh-CN','ja','en','vi')),
  session_hash TEXT NOT NULL REFERENCES account_sessions(hash) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES staff_accounts(id) ON DELETE CASCADE,
  portal TEXT NOT NULL CHECK(portal IN ('platform','admin','store')),
  tenant_id TEXT,
  store_id TEXT,
  account_version INTEGER NOT NULL CHECK(account_version >= 0),
  tenant_cursor INTEGER NOT NULL DEFAULT 0 CHECK(tenant_cursor >= 0),
  platform_start_cursor INTEGER NOT NULL DEFAULT 0 CHECK(platform_start_cursor >= 0),
  platform_cursor INTEGER NOT NULL DEFAULT 0 CHECK(platform_cursor >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_success_at TEXT,
  failure_count INTEGER NOT NULL DEFAULT 0 CHECK(failure_count >= 0),
  CHECK(
    (portal = 'platform' AND tenant_id IS NULL AND store_id IS NULL) OR
    (portal = 'admin' AND tenant_id IS NOT NULL AND store_id IS NULL) OR
    (portal = 'store' AND tenant_id IS NOT NULL AND store_id IS NOT NULL)
  ),
  UNIQUE(session_hash, device_id)
);
CREATE INDEX IF NOT EXISTS push_subscriptions_tenant ON push_subscriptions(tenant_id, portal, user_id);
CREATE INDEX IF NOT EXISTS push_subscriptions_platform ON push_subscriptions(portal, user_id) WHERE portal='platform';

-- One delivery row per subscription and source event prevents retries or
-- concurrent requests from producing duplicate system notifications.
CREATE TABLE IF NOT EXISTS push_deliveries (
  subscription_id TEXT NOT NULL REFERENCES push_subscriptions(id) ON DELETE CASCADE,
  event_scope TEXT NOT NULL CHECK(event_scope IN ('tenant','platform')),
  event_id INTEGER NOT NULL CHECK(event_id > 0),
  status TEXT NOT NULL CHECK(status IN ('sending','delivered','failed','discarded')),
  attempts INTEGER NOT NULL DEFAULT 1 CHECK(attempts BETWEEN 1 AND 3),
  response_status INTEGER,
  updated_at TEXT NOT NULL,
  delivered_at TEXT,
  PRIMARY KEY(subscription_id, event_scope, event_id)
);
CREATE INDEX IF NOT EXISTS push_deliveries_retry ON push_deliveries(status, updated_at);

-- CHECK failures make subscription writes atomic with their session guard.
CREATE TABLE IF NOT EXISTS push_write_assertions (
  id TEXT PRIMARY KEY,
  ok INTEGER NOT NULL CHECK(ok = 1)
);
