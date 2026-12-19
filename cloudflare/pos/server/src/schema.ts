// Drizzle schema for the AL3RRAB integrated cashier.
// Tables: menu catalog, orders + lines, shifts (drawer), cash movements,
// raw-material inventory, stock movements, and per-item recipes used for
// automatic ingredient deduction on each sale.

import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const menuItems = sqliteTable("menu_items", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  nameAr: text("name_ar").notNull(),
  nameEn: text("name_en").notNull(),
  category: text("category").notNull(),
  price: real("price").notNull(),
  code: text("code").notNull().default(""),
  // null = made to order (tracked through recipes); a number = ready stock
  // on the shelf that each sale decrements.
  stockQty: real("stock_qty"),
  active: integer("active").notNull().default(1),
  // staff marked it out ("خلصت الخامة") -> unavailable in ordering + alert
  outOfStock: integer("out_of_stock").notNull().default(0),
  expiryDate: text("expiry_date"),
  sortOrder: integer("sort_order").notNull().default(0),
});

export const orders = sqliteTable("orders", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  number: integer("number").notNull(),
  orderType: text("order_type", { enum: ["dine_in", "takeaway", "delivery"] })
    .notNull()
    .default("takeaway"),
  subtotal: real("subtotal").notNull(),
  discount: real("discount").notNull().default(0),
  total: real("total").notNull(),
  paymentMethod: text("payment_method", { enum: ["cash", "card", "instapay", "credit"] })
    .notNull()
    .default("cash"),
  // set when paymentMethod = "credit": the regular who owes this invoice
  creditCustomerId: integer("credit_customer_id"),
  paidAmount: real("paid_amount"),
  changeDue: real("change_due"),
  status: text("status", { enum: ["completed", "cancelled"] })
    .notNull()
    .default("completed"),
  cashier: text("cashier").notNull().default(""),
  // cashier = sold at the till; self = customer ordered themselves for pickup
  source: text("source", { enum: ["cashier", "self"] }).notNull().default("cashier"),
  customerName: text("customer_name").notNull().default(""),
  customerPhone: text("customer_phone").notNull().default(""),
  note: text("note").notNull().default(""),
  rating: integer("rating"),
  // self orders start unpaid until the counter confirms payment
  paymentStatus: text("payment_status", { enum: ["paid", "unpaid"] }).notNull().default("paid"),
  // pickup flow: new (self-order waiting) -> preparing -> ready -> done
  prepStatus: text("prep_status", { enum: ["new", "preparing", "ready", "done"] })
    .notNull()
    .default("done"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const orderLines = sqliteTable("order_lines", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  orderId: integer("order_id").notNull(),
  menuItemId: integer("menu_item_id"),
  nameAr: text("name_ar").notNull(),
  nameEn: text("name_en").notNull(),
  unitPrice: real("unit_price").notNull(),
  qty: integer("qty").notNull(),
  category: text("category").notNull().default(""),
});

export const shifts = sqliteTable("shifts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  openedAt: integer("opened_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  closedAt: integer("closed_at", { mode: "timestamp_ms" }),
  openingFloat: real("opening_float").notNull().default(0),
  countedCash: real("counted_cash"),
  openedBy: text("opened_by").notNull().default(""),
  closedBy: text("closed_by").notNull().default(""),
  handoverNote: text("handover_note").notNull().default(""),
  openingChecklist: text("opening_checklist").notNull().default(""),
  closingChecklist: text("closing_checklist").notNull().default(""),
  status: text("status", { enum: ["open", "closed"] }).notNull().default("open"),
});

export const cashMovements = sqliteTable("cash_movements", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  shiftId: integer("shift_id").notNull(),
  kind: text("kind", { enum: ["expense", "cash_in"] }).notNull(),
  amount: real("amount").notNull(),
  note: text("note").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const inventoryItems = sqliteTable("inventory_items", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  unit: text("unit").notNull(),
  qty: real("qty").notNull().default(0),
  minLevel: real("min_level").notNull().default(0),
  costPerUnit: real("cost_per_unit").notNull().default(0),
  outOfStock: integer("out_of_stock").notNull().default(0),
  expiryDate: text("expiry_date"),
  supplierPhone: text("supplier_phone").notNull().default(""),
  active: integer("active").notNull().default(1),
});

export const stockMovements = sqliteTable("stock_movements", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  inventoryId: integer("inventory_id").notNull(),
  kind: text("kind", {
    enum: ["purchase", "consumption", "waste", "correction", "return"],
  }).notNull(),
  qtyDelta: real("qty_delta").notNull(),
  note: text("note").notNull().default(""),
  orderId: integer("order_id"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const recipes = sqliteTable("recipes", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  menuItemId: integer("menu_item_id").notNull(),
  inventoryId: integer("inventory_id").notNull(),
  qtyPerUnit: real("qty_per_unit").notNull(),
});

// Append-only audit trail: who did what, when. No action updates or deletes it.
export const auditLog = sqliteTable("audit_log", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  actor: text("actor").notNull().default(""),
  action: text("action").notNull(),
  details: text("details").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const customers = sqliteTable("customers", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  phone: text("phone").notNull().unique(),
  name: text("name").notNull().default(""),
  optInOffers: integer("opt_in_offers").notNull().default(0),
  // Loyalty card: one stamp per order placed with this phone number.
  loyaltyStamps: integer("loyalty_stamps").notNull().default(0),
  loyaltyRewards: integer("loyalty_rewards").notNull().default(0),
  // Phone ownership check: stamps/discount only count once verified.
  phoneVerified: integer("phone_verified").notNull().default(0),
  verifyCodeHash: text("verify_code_hash").notNull().default(""),
  // Plain code shown to the cashier (free verification: cashier tells the
  // customer the code at the counter). Cleared once verified/expired use.
  verifyCodePlain: text("verify_code_plain").notNull().default(""),
  verifyExpiresAt: integer("verify_expires_at", { mode: "timestamp_ms" }),
  verifyAttempts: integer("verify_attempts").notNull().default(0),
  verifyLastSentAt: integer("verify_last_sent_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// Single-row loyalty settings (id = 1), editable by the manager.
export const loyaltySettings = sqliteTable("loyalty_settings", {
  id: integer("id").primaryKey(),
  stampsNeeded: integer("stamps_needed").notNull().default(5),
  rewardText: text("reward_text").notNull().default("الكوب السادس مجاني"),
});

// Every stamp change: earn / cancel reversal / redeem / manual edit.
export const loyaltyEvents = sqliteTable("loyalty_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  customerId: integer("customer_id").notNull(),
  orderId: integer("order_id"),
  delta: integer("delta").notNull(),
  kind: text("kind", { enum: ["earn", "reversal", "redeem", "manual"] }).notNull(),
  note: text("note").notNull().default(""),
  actor: text("actor").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const attendance = sqliteTable("attendance", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  staffName: text("staff_name").notNull(),
  clockIn: integer("clock_in", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  clockOut: integer("clock_out", { mode: "timestamp_ms" }),
});

export const staffRates = sqliteTable("staff_rates", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  staffName: text("staff_name").notNull().unique(),
  rateType: text("rate_type", { enum: ["hourly", "daily", "monthly"] }).notNull().default("hourly"),
  rate: real("rate").notNull().default(0),
  overtimeMultiplier: real("overtime_multiplier").notNull().default(1.5),
  dailyHours: real("daily_hours").notNull().default(9),
  workDaysMonth: real("work_days_month").notNull().default(26),
  scheduledStart: text("scheduled_start").notNull().default(""),
});

export const payrollAdjustments = sqliteTable("payroll_adjustments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  staffName: text("staff_name").notNull(),
  month: text("month").notNull(),
  kind: text("kind", { enum: ["deduction", "advance", "bonus"] }).notNull(),
  amount: real("amount").notNull(),
  note: text("note").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// Staff login accounts: each person has their own numeric PIN code and a
// role (manager / cashier-barista) that decides what they can open.
export const staffAccounts = sqliteTable("staff_accounts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  pin: text("pin").notNull().unique(),
  role: text("role", { enum: ["manager", "cashier"] })
    .notNull()
    .default("cashier"),
  active: integer("active").notNull().default(1),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const payrollPayments = sqliteTable("payroll_payments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  staffName: text("staff_name").notNull(),
  month: text("month").notNull(),
  paidAt: integer("paid_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// Invoice parked on a table (F9): the whole cart snapshot, restored later
// into the till exactly as it was left.
export const heldInvoices = sqliteTable("held_invoices", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  tableLabel: text("table_label").notNull(),
  // JSON snapshot: { lines: [{ item, qty }], discount, discountPct,
  // orderType, note, phone, optIn }
  cartJson: text("cart_json").notNull(),
  total: real("total").notNull().default(0),
  cashier: text("cashier").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// Regulars who pay later (آجل). Balance = charges - payments in
// credit_transactions; never stored, always computed.
export const creditCustomers = sqliteTable("credit_customers", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  phone: text("phone").notNull().default(""),
  note: text("note").notNull().default(""),
  active: integer("active").notNull().default(1),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const creditTransactions = sqliteTable("credit_transactions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  customerId: integer("customer_id").notNull(),
  kind: text("kind", { enum: ["charge", "payment"] }).notNull(),
  amount: real("amount").notNull(),
  // charge from a POS invoice; null for manual entries / payments
  orderId: integer("order_id"),
  method: text("method").notNull().default(""),
  note: text("note").notNull().default(""),
  actor: text("actor").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// Web Push (free, from the menu site): one row per browser subscription,
// linked to the customer's phone / loyalty customer / latest order.
export const pushSubscriptions = sqliteTable("push_subscriptions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  endpoint: text("endpoint").notNull().unique(),
  p256dh: text("p256dh").notNull(),
  auth: text("auth").notNull(),
  phone: text("phone").notNull().default(""),
  customerId: integer("customer_id"),
  orderId: integer("order_id"),
  userAgent: text("user_agent").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  lastSeenAt: integer("last_seen_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// Single-row VAPID keypair for Web Push (generated once by the server).
export const pushSettings = sqliteTable("push_settings", {
  id: integer("id").primaryKey(),
  vapidPublic: text("vapid_public").notNull(),
  vapidPrivateJwk: text("vapid_private_jwk").notNull(),
});
