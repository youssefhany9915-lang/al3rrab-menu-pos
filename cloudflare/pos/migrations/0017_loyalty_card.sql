ALTER TABLE customers ADD COLUMN loyalty_stamps INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE customers ADD COLUMN loyalty_rewards INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE customers ADD COLUMN phone_verified INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE customers ADD COLUMN verify_code_hash TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE customers ADD COLUMN verify_expires_at INTEGER;
--> statement-breakpoint
ALTER TABLE customers ADD COLUMN verify_attempts INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE customers ADD COLUMN verify_last_sent_at INTEGER;
--> statement-breakpoint
CREATE TABLE loyalty_settings (
  id INTEGER PRIMARY KEY,
  stamps_needed INTEGER NOT NULL DEFAULT 5,
  reward_text TEXT NOT NULL DEFAULT 'الكوب السادس مجاني'
);
--> statement-breakpoint
INSERT INTO loyalty_settings (id, stamps_needed, reward_text) VALUES (1, 5, 'الكوب السادس مجاني');
--> statement-breakpoint
CREATE TABLE loyalty_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id INTEGER NOT NULL,
  order_id INTEGER,
  delta INTEGER NOT NULL,
  kind TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  actor TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
