ALTER TABLE shifts ADD COLUMN handover_note TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE shifts ADD COLUMN opening_checklist TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE shifts ADD COLUMN closing_checklist TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE inventory_items ADD COLUMN supplier_phone TEXT NOT NULL DEFAULT '';
