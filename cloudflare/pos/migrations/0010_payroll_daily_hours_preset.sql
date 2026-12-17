ALTER TABLE staff_rates ADD COLUMN daily_hours REAL NOT NULL DEFAULT 9;
--> statement-breakpoint
ALTER TABLE staff_rates ADD COLUMN work_days_month REAL NOT NULL DEFAULT 26;
