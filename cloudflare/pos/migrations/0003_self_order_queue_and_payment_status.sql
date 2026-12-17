ALTER TABLE orders ADD COLUMN source TEXT NOT NULL DEFAULT 'cashier';
--> statement-breakpoint
ALTER TABLE orders ADD COLUMN customer_name TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE orders ADD COLUMN payment_status TEXT NOT NULL DEFAULT 'paid';
--> statement-breakpoint
ALTER TABLE orders ADD COLUMN prep_status TEXT NOT NULL DEFAULT 'done';
