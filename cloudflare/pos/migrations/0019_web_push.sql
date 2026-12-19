CREATE TABLE push_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  customer_id INTEGER,
  order_id INTEGER,
  user_agent TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);
CREATE INDEX push_subscriptions_phone_idx ON push_subscriptions (phone);
CREATE INDEX push_subscriptions_customer_idx ON push_subscriptions (customer_id);
CREATE TABLE push_settings (
  id INTEGER PRIMARY KEY,
  vapid_public TEXT NOT NULL,
  vapid_private_jwk TEXT NOT NULL
);
