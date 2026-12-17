ALTER TABLE inventory_items ADD COLUMN expiry_date TEXT;
--> statement-breakpoint
ALTER TABLE menu_items ADD COLUMN expiry_date TEXT;
--> statement-breakpoint
ALTER TABLE orders ADD COLUMN rating INTEGER;
