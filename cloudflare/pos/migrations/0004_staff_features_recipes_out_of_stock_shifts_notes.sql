ALTER TABLE menu_items ADD COLUMN out_of_stock INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE inventory_items ADD COLUMN out_of_stock INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE shifts ADD COLUMN opened_by TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE shifts ADD COLUMN closed_by TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE orders ADD COLUMN note TEXT NOT NULL DEFAULT '';
