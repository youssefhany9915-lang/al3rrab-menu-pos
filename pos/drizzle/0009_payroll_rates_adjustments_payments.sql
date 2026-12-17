CREATE TABLE staff_rates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_name TEXT NOT NULL UNIQUE,
  rate_type TEXT NOT NULL DEFAULT 'hourly',
  rate REAL NOT NULL DEFAULT 0,
  overtime_multiplier REAL NOT NULL DEFAULT 1.5
);
--> statement-breakpoint
CREATE TABLE payroll_adjustments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_name TEXT NOT NULL,
  month TEXT NOT NULL,
  kind TEXT NOT NULL,
  amount REAL NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE payroll_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_name TEXT NOT NULL,
  month TEXT NOT NULL,
  paid_at INTEGER NOT NULL,
  UNIQUE(staff_name, month)
);
