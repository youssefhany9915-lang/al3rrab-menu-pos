// Actions for the AL3RRAB integrated cashier: menu catalog, POS orders with
// automatic recipe-based stock deduction, drawer/shift reconciliation,
// raw-material inventory, and daily reports. All state lives in ctx.db.

import { defineAction, z, type ActionsModule, type Ctx } from "./shims";
import { and, asc, desc, eq, gte, inArray, lt } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import * as schema from "./schema";
import { b64urlDecode, sendPushToSubs, vapidKeys } from "./push";
import { gwConfig, saveLink, upsertLoyaltyObject } from "./googleWallet";

const CAIRO = "Africa/Cairo";
const round2 = (n: number) => Math.round(n * 100) / 100;

// --- Cairo day helpers -------------------------------------------------------

function cairoToday(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: CAIRO,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function tzOffsetMs(tz: string, date: Date): number {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const parts: Record<string, string> = {};
  for (const p of dtf.formatToParts(date)) parts[p.type] = p.value;
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

function cairoMidnight(dateStr: string): Date {
  const [y = 1970, m = 1, d = 1] = dateStr.split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d, 0, 0, 0);
  let t = guess - tzOffsetMs(CAIRO, new Date(guess));
  t = guess - tzOffsetMs(CAIRO, new Date(t));
  return new Date(t);
}

function dayRange(dateStr: string): { start: Date; end: Date } {
  const start = cairoMidnight(dateStr);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return { start, end };
}

// --- Shared shapes -----------------------------------------------------------

const menuItemShape = z.object({
  id: z.number(),
  nameAr: z.string(),
  nameEn: z.string(),
  category: z.string(),
  price: z.number(),
  code: z.string(),
  stockQty: z.number().nullable(),
  makeable: z.number().nullable(),
  active: z.boolean(),
  outOfStock: z.boolean(),
  expiryDate: z.string().nullable(),
});

const inventoryItemShape = z.object({
  id: z.number(),
  name: z.string(),
  unit: z.string(),
  qty: z.number(),
  minLevel: z.number(),
  costPerUnit: z.number(),
  value: z.number(),
  status: z.enum(["ok", "low", "out"]),
  outOfStock: z.boolean(),
  expiryDate: z.string().nullable(),
  supplierPhone: z.string(),
});

const orderShape = z.object({
  id: z.number(),
  number: z.number(),
  orderType: z.string(),
  subtotal: z.number(),
  discount: z.number(),
  total: z.number(),
  paymentMethod: z.string(),
  paidAmount: z.number().nullable(),
  changeDue: z.number().nullable(),
  status: z.string(),
  cashier: z.string(),
  source: z.string(),
  customerName: z.string(),
  customerPhone: z.string(),
  note: z.string(),
  rating: z.number().nullable(),
  paymentStatus: z.string(),
  prepStatus: z.string(),
  createdAt: z.string(),
  lines: z.array(
    z.object({
      nameAr: z.string(),
      nameEn: z.string(),
      unitPrice: z.number(),
      qty: z.number(),
      category: z.string(),
    }),
  ),
});

const shiftShape = z.object({
  id: z.number(),
  openedAt: z.string(),
  closedAt: z.string().nullable(),
  openingFloat: z.number(),
  cashSales: z.number(),
  expenses: z.number(),
  cashIn: z.number(),
  expectedCash: z.number(),
  countedCash: z.number().nullable(),
  openedBy: z.string(),
  closedBy: z.string(),
  sales: z.number(),
  ordersCount: z.number(),
  handoverNote: z.string(),
  openingChecklist: z.string(),
  closingChecklist: z.string(),
  variance: z.number().nullable(),
  status: z.string(),
  movements: z.array(
    z.object({
      id: z.number(),
      kind: z.string(),
      amount: z.number(),
      note: z.string(),
      createdAt: z.string(),
    }),
  ),
});

type ShiftRow = typeof schema.shifts.$inferSelect;
type OrderRow = typeof schema.orders.$inferSelect;

function stockStatus(qty: number, minLevel: number): "ok" | "low" | "out" {
  if (qty <= 0) return "out";
  if (qty <= minLevel) return "low";
  return "ok";
}

async function loadShiftView(ctx: Ctx, shift: ShiftRow): Promise<z.infer<typeof shiftShape>> {
  const db = ctx.db<typeof schema>();
  const conditions = [
    eq(schema.orders.paymentMethod, "cash"),
    eq(schema.orders.status, "completed"),
    eq(schema.orders.paymentStatus, "paid"),
    gte(schema.orders.createdAt, shift.openedAt),
  ];
  if (shift.closedAt) conditions.push(lt(schema.orders.createdAt, shift.closedAt));
  const cashOrders = await db
    .select()
    .from(schema.orders)
    .where(and(...conditions));
  const cashSales = round2(cashOrders.reduce((s, o) => s + o.total, 0));
  const shiftOrderConds = [
    eq(schema.orders.status, "completed"),
    eq(schema.orders.paymentStatus, "paid"),
    gte(schema.orders.createdAt, shift.openedAt),
  ];
  if (shift.closedAt) shiftOrderConds.push(lt(schema.orders.createdAt, shift.closedAt));
  const shiftOrders = await db.select().from(schema.orders).where(and(...shiftOrderConds));
  const movements = await db
    .select()
    .from(schema.cashMovements)
    .where(eq(schema.cashMovements.shiftId, shift.id))
    .orderBy(asc(schema.cashMovements.id));
  const expenses = round2(
    movements.filter((m) => m.kind === "expense").reduce((s, m) => s + m.amount, 0),
  );
  const cashIn = round2(
    movements.filter((m) => m.kind === "cash_in").reduce((s, m) => s + m.amount, 0),
  );
  const expectedCash = round2(shift.openingFloat + cashSales + cashIn - expenses);
  return {
    id: shift.id,
    openedAt: shift.openedAt.toISOString(),
    closedAt: shift.closedAt ? shift.closedAt.toISOString() : null,
    openingFloat: shift.openingFloat,
    cashSales,
    expenses,
    cashIn,
    expectedCash,
    countedCash: shift.countedCash,
    openedBy: shift.openedBy,
    closedBy: shift.closedBy,
    sales: round2(shiftOrders.reduce((sum, o) => sum + o.total, 0)),
    ordersCount: shiftOrders.length,
    handoverNote: shift.handoverNote,
    openingChecklist: shift.openingChecklist,
    closingChecklist: shift.closingChecklist,
    variance: shift.countedCash == null ? null : round2(shift.countedCash - expectedCash),
    status: shift.status,
    movements: movements.map((m) => ({
      id: m.id,
      kind: m.kind,
      amount: m.amount,
      note: m.note,
      createdAt: m.createdAt.toISOString(),
    })),
  };
}

async function openShiftRow(ctx: Ctx): Promise<ShiftRow | null> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.shifts)
    .where(eq(schema.shifts.status, "open"))
    .orderBy(desc(schema.shifts.id))
    .limit(1);
  return rows[0] ?? null;
}

async function ordersWithLines(ctx: Ctx, rows: OrderRow[]): Promise<z.infer<typeof orderShape>[]> {
  const db = ctx.db<typeof schema>();
  if (rows.length === 0) return [];
  const lines = await db
    .select()
    .from(schema.orderLines)
    .where(inArray(schema.orderLines.orderId, rows.map((r) => r.id)))
    .orderBy(asc(schema.orderLines.id));
  return rows.map((o) => ({
    id: o.id,
    number: o.number,
    orderType: o.orderType,
    subtotal: o.subtotal,
    discount: o.discount,
    total: o.total,
    paymentMethod: o.paymentMethod,
    paidAmount: o.paidAmount,
    changeDue: o.changeDue,
    status: o.status,
    cashier: o.cashier,
    source: o.source,
    customerName: o.customerName,
    customerPhone: o.customerPhone,
    note: o.note,
    rating: o.rating,
    paymentStatus: o.paymentStatus,
    prepStatus: o.prepStatus,
    createdAt: o.createdAt.toISOString(),
    lines: lines
      .filter((l) => l.orderId === o.id)
      .map((l) => ({
        nameAr: l.nameAr,
        nameEn: l.nameEn,
        unitPrice: l.unitPrice,
        qty: l.qty,
        category: l.category,
      })),
  }));
}

type MenuRow = typeof schema.menuItems.$inferSelect;

/** Append-only audit entry: who did what. Never updated or deleted. */
async function audit(ctx: Ctx, actor: string, action: string, details = "") {
  const db = ctx.db<typeof schema>();
  await db.insert(schema.auditLog).values({ actor: actor || "—", action, details });
}

/** Menu rows plus, per item, how many servings the current raw stock can make
 *  (null when the item has no recipe). Ready-stock items report stockQty. */
async function menuView(ctx: Ctx): Promise<z.infer<typeof menuItemShape>[]> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.menuItems)
    .orderBy(asc(schema.menuItems.category), asc(schema.menuItems.sortOrder), asc(schema.menuItems.id));
  const recipeRows = await db.select().from(schema.recipes);
  const invRows = await db.select().from(schema.inventoryItems);
  const invQty = new Map(invRows.map((i) => [i.id, i.outOfStock === 1 ? 0 : i.qty]));
  const byItem = new Map<number, { inventoryId: number; qtyPerUnit: number }[]>();
  for (const r of recipeRows) {
    const arr = byItem.get(r.menuItemId) ?? [];
    arr.push({ inventoryId: r.inventoryId, qtyPerUnit: r.qtyPerUnit });
    byItem.set(r.menuItemId, arr);
  }
  return rows.map((r: MenuRow) => {
    const lines = byItem.get(r.id);
    let makeable: number | null = null;
    if (lines && lines.length > 0) {
      makeable = Math.max(
        0,
        Math.min(...lines.map((l) => Math.floor((invQty.get(l.inventoryId) ?? 0) / l.qtyPerUnit))),
      );
    }
    return {
      id: r.id,
      nameAr: r.nameAr,
      nameEn: r.nameEn,
      category: r.category,
      price: r.price,
      code: r.code,
      stockQty: r.stockQty,
      makeable: r.outOfStock === 1 ? 0 : makeable,
      active: r.active === 1,
      outOfStock: r.outOfStock === 1,
      expiryDate: r.expiryDate,
    };
  });
}

async function inventoryView(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  const items = await db
    .select()
    .from(schema.inventoryItems)
    .where(eq(schema.inventoryItems.active, 1))
    .orderBy(asc(schema.inventoryItems.id));
  return items.map((i) => ({
    id: i.id,
    name: i.name,
    unit: i.unit,
    qty: i.qty,
    minLevel: i.minLevel,
    costPerUnit: i.costPerUnit,
    value: round2(i.qty * i.costPerUnit),
    status: i.outOfStock === 1 ? "out" : stockStatus(i.qty, i.minLevel),
    outOfStock: i.outOfStock === 1,
    expiryDate: i.expiryDate,
    supplierPhone: i.supplierPhone,
  }));
}

/** Verifies that `pin` belongs to an active manager account. Staff codes are
 *  secrets: anything that reads or changes them must prove a manager code. */
async function requireManager(ctx: Ctx, pin: string) {
  const db = ctx.db<typeof schema>();
  const [row] = await db
    .select()
    .from(schema.staffAccounts)
    .where(and(eq(schema.staffAccounts.pin, pin), eq(schema.staffAccounts.active, 1)));
  if (!row || row.role !== "manager") throw new Error("العملية دي للمدير بس — سجّل دخول برمز مدير");
  return row;
}

// --- Loyalty card ------------------------------------------------------------

/** Canonical Egyptian mobile: 01xxxxxxxxx. Accepts +20 / 0020 / Arabic digits. */
export function normalizePhone(raw: string): string {
  let d = (raw || "")
    .replace(/[٠-٩]/g, (c) => String("٠١٢٣٤٥٦٧٨٩".indexOf(c)))
    .replace(/[^0-9]/g, "");
  if (d.startsWith("0020")) d = d.slice(4);
  else if (d.startsWith("20") && d.length === 12) d = d.slice(2);
  if (d.length === 10 && d.startsWith("1")) d = `0${d}`;
  return d;
}

const loyaltyShape = z.object({
  stamps: z.number(),
  stampsNeeded: z.number(),
  rewardText: z.string(),
  rewardReady: z.boolean(),
  verified: z.boolean(),
});

async function loyaltySettingsRow(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  const [row] = await db.select().from(schema.loyaltySettings).where(eq(schema.loyaltySettings.id, 1));
  if (row) return row;
  const [created] = await db
    .insert(schema.loyaltySettings)
    .values({ id: 1, stampsNeeded: 5, rewardText: "الكوب السادس مجاني" })
    .returning();
  return created ?? { id: 1, stampsNeeded: 5, rewardText: "الكوب السادس مجاني" };
}

function loyaltyView(
  stamps: number,
  settings: { stampsNeeded: number; rewardText: string },
  verified = true,
) {
  return {
    stamps,
    stampsNeeded: settings.stampsNeeded,
    rewardText: settings.rewardText,
    rewardReady: stamps >= settings.stampsNeeded,
    verified,
  };
}

// --- Phone verification (4-digit SMS code) -----------------------------------
// Sending needs a paid SMS provider. Configure Worker secrets:
//   SMS_PROVIDER_URL  - HTTPS endpoint accepting POST JSON {to, text, sender}
//   SMS_API_KEY       - sent as Authorization: Bearer <key> (optional)
//   SMS_SENDER        - sender name/number (optional)
// Without SMS_PROVIDER_URL no message is sent and the API says so plainly;
// staff can still verify a customer in person from the cashier.

async function hashCode(phone: string, code: string): Promise<string> {
  const data = new TextEncoder().encode(`al3rrab:${phone}:${code}`);
  const buf = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function smsConfigured(ctx: Ctx): boolean {
  return !!(ctx.env?.SMS_PROVIDER_URL || (ctx.env?.SMS_USER && ctx.env?.SMS_PASSWORD));
}

async function sendSms(ctx: Ctx, phone: string, text: string): Promise<boolean> {
  // Together / Masr Bokra (Egyptian provider): HTTPS GET with user/password.
  // Set Worker secrets SMS_USER, SMS_PASSWORD, SMS_SENDER (approved sender name).
  if (ctx.env?.SMS_USER && ctx.env?.SMS_PASSWORD) {
    const intl = phone.startsWith("0") ? `2${phone}` : phone;
    const q = new URLSearchParams({
      user: ctx.env.SMS_USER,
      password: ctx.env.SMS_PASSWORD,
      numbers: intl,
      sender: ctx.env?.SMS_SENDER ?? "AL3RRAB",
      message: text,
      lang: /[^\x00-\x7F]/.test(text) ? "ar" : "en",
    });
    const res = await fetch(`https://sms.masrbokra.com/sendsms.php?${q.toString()}`);
    const body = (await res.text()).trim();
    if (!res.ok || !(body === "1" || body.startsWith("1:"))) {
      throw new Error("تعذّر إرسال الرسالة عبر خدمة SMS");
    }
    return true;
  }
  const url = ctx.env?.SMS_PROVIDER_URL;
  if (!url) return false;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(ctx.env?.SMS_API_KEY ? { authorization: `Bearer ${ctx.env.SMS_API_KEY}` } : {}),
    },
    body: JSON.stringify({ to: phone, text, sender: ctx.env?.SMS_SENDER ?? "AL3RRAB" }),
  });
  if (!res.ok) throw new Error("تعذّر إرسال رسالة التحقق — حاول مرة أخرى");
  return true;
}

function newVerifyCode(): string {
  return String(1000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 9000));
}

// Free verification: the code is shown to the cashier in the loyalty list,
// who tells it to the customer at the counter; the customer types it in
// the menu. No SMS is sent for verification.
async function ensureVerifyCode(ctx: Ctx, cust: typeof schema.customers.$inferSelect) {
  const db = ctx.db<typeof schema>();
  const now = Date.now();
  if (
    cust.verifyCodePlain &&
    cust.verifyExpiresAt &&
    cust.verifyExpiresAt.getTime() > now
  ) {
    return cust.verifyCodePlain;
  }
  const code = newVerifyCode();
  await db
    .update(schema.customers)
    .set({
      verifyCodeHash: await hashCode(cust.phone, code),
      verifyCodePlain: code,
      verifyExpiresAt: new Date(now + 30 * 60_000),
      verifyAttempts: 0,
      verifyLastSentAt: new Date(now),
    })
    .where(eq(schema.customers.id, cust.id));
  return code;
}

// When a phone gets verified at pickup, credit the stamp for the customer's
// latest order (last 24h) that earned none, and apply the 20% first-order
// discount if that order is still unpaid at the counter.
async function creditLatestOrderOnVerify(
  ctx: Ctx,
  cust: typeof schema.customers.$inferSelect,
): Promise<number> {
  const db = ctx.db<typeof schema>();
  const since = new Date(Date.now() - 24 * 60 * 60_000);
  const rows = await db
    .select()
    .from(schema.orders)
    .where(
      and(
        eq(schema.orders.customerPhone, cust.phone),
        eq(schema.orders.status, "completed"),
        gte(schema.orders.createdAt, since),
      ),
    )
    .orderBy(desc(schema.orders.id));
  const latest = rows[0];
  if (!latest) return cust.loyaltyStamps;
  const events = await db
    .select()
    .from(schema.loyaltyEvents)
    .where(
      and(
        eq(schema.loyaltyEvents.orderId, latest.id),
        eq(schema.loyaltyEvents.customerId, cust.id),
        eq(schema.loyaltyEvents.kind, "earn"),
      ),
    );
  let stamps = cust.loyaltyStamps;
  if (events.length === 0) {
    stamps += 1;
    await db
      .update(schema.customers)
      .set({ loyaltyStamps: stamps })
      .where(eq(schema.customers.id, cust.id));
    await db.insert(schema.loyaltyEvents).values({
      customerId: cust.id,
      orderId: latest.id,
      delta: 1,
      kind: "earn",
      note: `طلب #${latest.number} (بعد التفعيل)`,
      actor: "عميل",
    });
  }
  if (
    latest.source === "self" &&
    latest.paymentStatus === "unpaid" &&
    latest.discount === 0 &&
    rows.length === 1
  ) {
    const disc = round2(latest.subtotal * 0.2);
    if (disc > 0) {
      await db
        .update(schema.orders)
        .set({ discount: disc, total: round2(latest.subtotal - disc) })
        .where(eq(schema.orders.id, latest.id));
    }
  }
  return stamps;
}


// --- Web Push notifications (free, from the menu site) ----------------------

async function pushSubsForPhone(ctx: Ctx, phone: string, orderId?: number) {
  const db = ctx.db<typeof schema>();
  const all = await db.select().from(schema.pushSubscriptions);
  return all.filter(
    (sub) => (phone && sub.phone === phone) || (orderId != null && sub.orderId === orderId),
  );
}

/** Best-effort: a push failure must never break selling / prep flow. */
async function notifyOrderReady(ctx: Ctx, order: typeof schema.orders.$inferSelect) {
  try {
    const subs = await pushSubsForPhone(ctx, order.customerPhone, order.id);
    await sendPushToSubs(
      ctx,
      subs,
      {
        title: "طلبك جاهز للاستلام ☕",
        body: `طلبك رقم ${order.number} جاهز — تفضّل للكاونتر في العرّاب`,
        url: "https://al3rrab.pages.dev/",
        tag: `order-${order.id}`,
      },
      "high",
    );
  } catch { /* ignore */ }
}

async function notifyLoyaltyComplete(
  ctx: Ctx,
  phone: string,
  rewardText: string,
) {
  try {
    const subs = await pushSubsForPhone(ctx, phone);
    await sendPushToSubs(ctx, subs, {
      title: "كارت اللويالتي كمل 🎉",
      body: `${rewardText} — اطلبه من الكاونتر في العرّاب`,
      url: "https://al3rrab.pages.dev/",
      tag: "loyalty-complete",
    });
  } catch { /* ignore */ }
}


// --- Google Wallet loyalty pass (Android) -----------------------------------
// Best-effort sync: a Wallet failure must never break selling. No-ops until
// the GW_* Worker secrets exist (issuer account approved by Google).
async function syncGoogleWallet(
  ctx: Ctx,
  cust: { id: number; phone: string; name: string; loyaltyStamps: number },
) {
  try {
    const cfg = gwConfig(ctx.env);
    if (!cfg) return;
    const settings = await loyaltySettingsRow(ctx);
    await upsertLoyaltyObject(cfg, cust, settings.stampsNeeded, settings.rewardText);
  } catch { /* ignore */ }
}

// --- Actions -----------------------------------------------------------------

export const Actions = {
  getDashboard: defineAction({
    description:
      "Returns today's sales summary, the open shift's expected cash and variance, low-stock alerts, and the latest orders for the dashboard.",
    request: z.object({}),
    response: z.object({
      today: z.object({
        date: z.string(),
        sales: z.number(),
        ordersCount: z.number(),
        avgOrder: z.number(),
        cashSales: z.number(),
      }),
      shift: shiftShape.nullable(),
      alerts: z.array(inventoryItemShape),
      newOrders: z.array(orderShape),
      outItems: z.array(z.object({ id: z.number(), nameAr: z.string() })),
      expiring: z.array(
        z.object({ name: z.string(), expiryDate: z.string(), daysLeft: z.number() }),
      ),
      inventoryValue: z.number(),
      recentOrders: z.array(orderShape),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const date = cairoToday();
      const { start, end } = dayRange(date);
      const todayOrders = await db
        .select()
        .from(schema.orders)
        .where(
          and(
            eq(schema.orders.status, "completed"),
            eq(schema.orders.paymentStatus, "paid"),
            gte(schema.orders.createdAt, start),
            lt(schema.orders.createdAt, end),
          ),
        );
      const sales = round2(todayOrders.reduce((s, o) => s + o.total, 0));
      const cashSales = round2(
        todayOrders.filter((o) => o.paymentMethod === "cash").reduce((s, o) => s + o.total, 0),
      );
      const shift = await openShiftRow(ctx);
      const inv = await inventoryView(ctx);
      const newRows = await db
        .select()
        .from(schema.orders)
        .where(and(eq(schema.orders.prepStatus, "new"), eq(schema.orders.status, "completed")))
        .orderBy(asc(schema.orders.id));
      const menuRows = await db.select().from(schema.menuItems);
      const outRows = menuRows.filter((r) => r.outOfStock === 1);
      const recent = await db
        .select()
        .from(schema.orders)
        .orderBy(desc(schema.orders.id))
        .limit(8);
      return {
        today: {
          date,
          sales,
          ordersCount: todayOrders.length,
          avgOrder: todayOrders.length ? round2(sales / todayOrders.length) : 0,
          cashSales,
        },
        shift: shift ? await loadShiftView(ctx, shift) : null,
        alerts: inv.filter((i) => i.status !== "ok"),
        newOrders: await ordersWithLines(ctx, newRows),
        outItems: outRows.map((r) => ({ id: r.id, nameAr: r.nameAr })),
        expiring: (() => {
          const todayMs = cairoMidnight(date).getTime();
          const all = [
            ...inv.filter((i) => i.expiryDate).map((i) => ({ name: i.name, expiryDate: i.expiryDate as string })),
            ...menuRows.filter((r) => r.expiryDate).map((r) => ({ name: r.nameAr, expiryDate: r.expiryDate as string })),
          ];
          // also menu items with expiry that are not out of stock
          return all
            .map((x) => ({ ...x, daysLeft: Math.round((cairoMidnight(x.expiryDate).getTime() - todayMs) / 86400000) }))
            .filter((x) => x.daysLeft <= 2)
            .sort((a, b) => a.daysLeft - b.daysLeft);
        })(),
        inventoryValue: round2(inv.reduce((s, i) => s + i.value, 0)),
        recentOrders: await ordersWithLines(ctx, recent),
      };
    },
  }),

  getMenu: defineAction({
    description:
      "Lists every menu item (active and inactive) with its barcode code, ready stock, and how many servings current raw materials can make.",
    request: z.object({}),
    response: z.object({ items: z.array(menuItemShape) }),
    async handler(ctx) {
      return { items: await menuView(ctx) };
    },
  }),

  saveMenuItem: defineAction({
    description:
      "Creates a product or updates its names, barcode code, category, price, and ready stock (null stock = made to order via recipes).",
    request: z.object({
      id: z.number().int().positive().nullable().default(null),
      nameAr: z.string().trim().min(1).max(120),
      nameEn: z.string().trim().min(1).max(120),
      category: z.string().trim().min(1).max(40),
      price: z.number().min(0).max(100000),
      code: z.string().trim().max(40).default(""),
      stockQty: z.number().min(0).max(1000000).nullable().default(null),
      expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null),
    }),
    response: z.object({ item: menuItemShape }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const values = {
        nameAr: args.nameAr,
        nameEn: args.nameEn,
        category: args.category,
        price: args.price,
        code: args.code,
        stockQty: args.stockQty,
        expiryDate: args.expiryDate,
      };
      let row: MenuRow | undefined;
      if (args.id) {
        const updated = await db
          .update(schema.menuItems)
          .set(values)
          .where(eq(schema.menuItems.id, args.id))
          .returning();
        row = updated[0];
      } else {
        const inserted = await db.insert(schema.menuItems).values(values).returning();
        row = inserted[0];
        if (row && !row.code) {
          const code = `AL3-${String(row.id).padStart(3, "0")}`;
          await db.update(schema.menuItems).set({ code }).where(eq(schema.menuItems.id, row.id));
          row = { ...row, code };
        }
      }
      if (!row) throw new Error("تعذّر حفظ الصنف");
      ctx.invalidateQueries();
      const view = (await menuView(ctx)).find((i) => i.id === row.id);
      if (!view) throw new Error("تعذّر حفظ الصنف");
      return { item: view };
    },
  }),

  deleteMenuItem: defineAction({
    description: "Deletes a product and its recipe; past invoices keep their saved line snapshots.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await db.batch([
        db.delete(schema.recipes).where(eq(schema.recipes.menuItemId, args.id)),
        db.delete(schema.menuItems).where(eq(schema.menuItems.id, args.id)),
      ]);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setMenuItemActive: defineAction({
    description: "Shows or hides a menu item on the cashier screen without deleting it.",
    request: z.object({ id: z.number().int().positive(), active: z.boolean() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.menuItems)
        .set({ active: args.active ? 1 : 0 })
        .where(eq(schema.menuItems.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  createOrder: defineAction({
    description:
      "Saves a POS order: computes totals, discount and change, and deducts recipe ingredients from inventory, returning any items whose stock went short.",
    request: z.object({
      lines: z
        .array(z.object({ menuItemId: z.number().int().positive(), qty: z.number().int().min(1).max(999) }))
        .min(1)
        .max(100),
      orderType: z.enum(["dine_in", "takeaway", "delivery"]),
      discount: z.number().min(0).max(1000000).default(0),
      paymentMethod: z.enum(["cash", "card", "instapay", "credit"]),
      creditCustomerId: z.number().int().positive().nullable().default(null),
      paidAmount: z.number().min(0).max(1000000).nullable().default(null),
      cashier: z.string().trim().max(60).default(""),
      source: z.enum(["cashier", "self"]).default("cashier"),
      customerName: z.string().trim().max(60).default(""),
      note: z.string().trim().max(200).default(""),
      discountPct: z.number().min(0).max(100).default(0),
      customerPhone: z.string().trim().max(20).default(""),
      optInOffers: z.boolean().default(false),
    }),
    response: z.object({
      order: z.object({
        id: z.number(),
        number: z.number(),
        total: z.number(),
        changeDue: z.number().nullable(),
      }),
      shortages: z.array(z.object({ name: z.string(), unit: z.string(), qty: z.number() })),
      loyalty: loyaltyShape.nullable(),
      firstOrderDiscount: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const items = await db
        .select()
        .from(schema.menuItems)
        .where(inArray(schema.menuItems.id, args.lines.map((l) => l.menuItemId)));
      const byId = new Map(items.map((i) => [i.id, i]));
      let creditCustomer: typeof schema.creditCustomers.$inferSelect | null = null;
      if (args.paymentMethod === "credit") {
        if (!args.creditCustomerId) throw new Error("اختار عميل الآجل الأول");
        const rows = await db
          .select()
          .from(schema.creditCustomers)
          .where(and(eq(schema.creditCustomers.id, args.creditCustomerId), eq(schema.creditCustomers.active, 1)));
        creditCustomer = rows[0] ?? null;
        if (!creditCustomer) throw new Error("عميل الآجل غير موجود");
      }
      let subtotal = 0;
      const lineRows: (typeof schema.orderLines.$inferInsert)[] = [];
      for (const line of args.lines) {
        const item = byId.get(line.menuItemId);
        if (!item) throw new Error("أحد الأصناف غير موجود في المنيو");
        if (item.outOfStock === 1) throw new Error(`${item.nameAr} خلص — مش متاح دلوقتي`);
        if (item.stockQty != null && line.qty > item.stockQty) {
          throw new Error(
            `الكمية غير كافية: ${item.nameAr} — المتاح ${item.stockQty} فقط`,
          );
        }
        subtotal += item.price * line.qty;
        lineRows.push({
          orderId: 0,
          menuItemId: item.id,
          nameAr: item.nameAr,
          nameEn: item.nameEn,
          unitPrice: item.price,
          qty: line.qty,
          category: item.category,
        });
      }
      subtotal = round2(subtotal);
      let discount = Math.min(round2(args.discount), subtotal);
      // Loyalty card offer: 20% off the first menu order for a verified
      // phone number that has never ordered before.
      const orderPhone = normalizePhone(
        creditCustomer && !args.customerPhone ? creditCustomer.phone : args.customerPhone,
      );
      let firstOrderDiscount = 0;
      if (args.source === "self" && orderPhone.length >= 10) {
        const [custRow] = await db
          .select()
          .from(schema.customers)
          .where(eq(schema.customers.phone, orderPhone));
        if (custRow && custRow.phoneVerified === 1) {
          const prior = await db
            .select({ id: schema.orders.id })
            .from(schema.orders)
            .where(
              and(eq(schema.orders.customerPhone, orderPhone), eq(schema.orders.status, "completed")),
            )
            .limit(1);
          if (prior.length === 0) {
            firstOrderDiscount = round2(subtotal * 0.2);
            discount = Math.max(discount, firstOrderDiscount);
          }
        }
      }
      const total = round2(subtotal - discount);
      const paidAmount = args.paymentMethod === "cash" ? args.paidAmount : null;
      const changeDue =
        paidAmount != null ? round2(Math.max(0, paidAmount - total)) : null;

      const { start, end } = dayRange(cairoToday());
      const todays = await db
        .select()
        .from(schema.orders)
        .where(and(gte(schema.orders.createdAt, start), lt(schema.orders.createdAt, end)));
      const number = todays.length + 1;

      const inserted = await db
        .insert(schema.orders)
        .values({
          number,
          orderType: args.orderType,
          subtotal,
          discount,
          total,
          paymentMethod: args.paymentMethod,
          creditCustomerId: creditCustomer ? creditCustomer.id : null,
          paidAmount,
          changeDue,
          status: "completed",
          cashier: args.source === "self" ? "" : args.cashier,
          source: args.source,
          customerName: creditCustomer ? creditCustomer.name : args.customerName,
          customerPhone: normalizePhone(creditCustomer && !args.customerPhone ? creditCustomer.phone : args.customerPhone),
          note: args.note,
          paymentStatus: args.source === "self" ? "unpaid" : "paid",
          prepStatus: args.source === "self" ? "new" : "preparing",
        })
        .returning();
      const order = inserted[0];
      if (!order) throw new Error("تعذّر حفظ الطلب");

      const statements: BatchItem<"sqlite">[] = lineRows.map((l) =>
        db.insert(schema.orderLines).values({ ...l, orderId: order.id }),
      );
      // Decrement ready stock for shelf products.
      for (const line of args.lines) {
        const item = byId.get(line.menuItemId);
        if (item && item.stockQty != null) {
          statements.push(
            db
              .update(schema.menuItems)
              .set({ stockQty: round2(item.stockQty - line.qty) })
              .where(eq(schema.menuItems.id, item.id)),
          );
        }
      }

      // Deduct recipe ingredients.
      const recipeRows = await db
        .select()
        .from(schema.recipes)
        .where(inArray(schema.recipes.menuItemId, args.lines.map((l) => l.menuItemId)));
      const deductions = new Map<number, number>();
      for (const line of args.lines) {
        for (const r of recipeRows.filter((x) => x.menuItemId === line.menuItemId)) {
          deductions.set(r.inventoryId, (deductions.get(r.inventoryId) ?? 0) + r.qtyPerUnit * line.qty);
        }
      }
      const shortages: { name: string; unit: string; qty: number }[] = [];
      if (deductions.size > 0) {
        const invRows = await db
          .select()
          .from(schema.inventoryItems)
          .where(inArray(schema.inventoryItems.id, [...deductions.keys()]));
        for (const inv of invRows) {
          const used = deductions.get(inv.id) ?? 0;
          const newQty = round2(inv.qty - used);
          statements.push(
            db.update(schema.inventoryItems).set({ qty: newQty }).where(eq(schema.inventoryItems.id, inv.id)),
          );
          statements.push(
            db.insert(schema.stockMovements).values({
              inventoryId: inv.id,
              kind: "consumption",
              qtyDelta: -used,
              note: `طلب #${number}`,
              orderId: order.id,
            }),
          );
          if (newQty < 0 || newQty <= inv.minLevel) {
            shortages.push({ name: inv.name, unit: inv.unit, qty: newQty });
          }
        }
      }
      const [first, ...rest] = statements;
      if (first) await db.batch([first, ...rest]);
      if (creditCustomer) {
        await db.insert(schema.creditTransactions).values({
          customerId: creditCustomer.id,
          kind: "charge",
          amount: total,
          orderId: order.id,
          method: "credit",
          note: `فاتورة #${number}`,
          actor: args.cashier,
        });
      }
      // Loyalty: every order placed with a phone number earns one stamp.
      let loyalty: z.infer<typeof loyaltyShape> | null = null;
      const phone = normalizePhone(
        creditCustomer && !args.customerPhone ? creditCustomer.phone : args.customerPhone,
      );
      if (phone.length >= 10) {
        const settings = await loyaltySettingsRow(ctx);
        const existing = await db.select().from(schema.customers).where(eq(schema.customers.phone, phone));
        let cust = existing[0];
        const verified = cust?.phoneVerified === 1;
        if (cust) {
          const stamps = cust.loyaltyStamps + (verified ? 1 : 0);
          await db
            .update(schema.customers)
            .set({
              name: args.customerName || cust.name,
              optInOffers: args.optInOffers ? 1 : cust.optInOffers,
              loyaltyStamps: stamps,
            })
            .where(eq(schema.customers.id, cust.id));
          cust = { ...cust, loyaltyStamps: stamps };
        } else {
          const [created] = await db
            .insert(schema.customers)
            .values({
              phone,
              name: creditCustomer ? creditCustomer.name : args.customerName,
              optInOffers: args.optInOffers ? 1 : 0,
              loyaltyStamps: 0,
            })
            .returning();
          cust = created;
        }
        if (cust && !verified && args.source === "self") {
          await ensureVerifyCode(ctx, cust);
        }
        if (cust) {
          if (verified) {
            const stampsBefore = cust.loyaltyStamps - 1;
            if (stampsBefore < settings.stampsNeeded && cust.loyaltyStamps >= settings.stampsNeeded) {
              await notifyLoyaltyComplete(ctx, phone, settings.rewardText);
            }
            await db.insert(schema.loyaltyEvents).values({
              customerId: cust.id,
              orderId: order.id,
              delta: 1,
              kind: "earn",
              note: `طلب #${number}`,
              actor: args.source === "self" ? "عميل" : args.cashier,
            });
          }
          loyalty = loyaltyView(cust.loyaltyStamps, settings, verified);
          if (verified) await syncGoogleWallet(ctx, cust);
        }
      }
      await audit(
        ctx,
        args.source === "self" ? args.customerName || "عميل" : args.cashier,
        args.source === "self" ? "طلب عميل" : "بيع",
        `طلب #${number} · ${total} جنيه${creditCustomer ? ` · آجل على ${creditCustomer.name}` : ""}${discount > 0 ? ` · خصم ${discount} جنيه${firstOrderDiscount > 0 ? " (أول طلب ٢٠٪)" : args.discountPct > 0 ? ` (${args.discountPct}%)` : ""}` : ""}`,
      );
      ctx.invalidateQueries();
      return { order: { id: order.id, number, total, changeDue }, shortages, loyalty, firstOrderDiscount };
    },
  }),

  listOrders: defineAction({
    description: "Lists orders for one Cairo calendar day (defaults to today) with totals by payment method and category.",
    request: z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null) }),
    response: z.object({
      date: z.string(),
      orders: z.array(orderShape),
      summary: z.object({
        total: z.number(),
        count: z.number(),
        cancelled: z.number(),
        byPayment: z.array(z.object({ method: z.string(), total: z.number(), count: z.number() })),
        byCategory: z.array(z.object({ category: z.string(), total: z.number(), qty: z.number() })),
      }),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const date = args.date ?? cairoToday();
      const { start, end } = dayRange(date);
      const rows = await db
        .select()
        .from(schema.orders)
        .where(and(gte(schema.orders.createdAt, start), lt(schema.orders.createdAt, end)))
        .orderBy(desc(schema.orders.id));
      const withLines = await ordersWithLines(ctx, rows);
      const done = rows.filter((o) => o.status === "completed" && o.paymentStatus === "paid");
      const byPaymentMap = new Map<string, { total: number; count: number }>();
      for (const o of done) {
        const cur = byPaymentMap.get(o.paymentMethod) ?? { total: 0, count: 0 };
        cur.total = round2(cur.total + o.total);
        cur.count += 1;
        byPaymentMap.set(o.paymentMethod, cur);
      }
      const doneIds = new Set(done.map((o) => o.id));
      const byCategoryMap = new Map<string, { total: number; qty: number }>();
      for (const o of withLines) {
        if (!doneIds.has(o.id)) continue;
        for (const l of o.lines) {
          const cur = byCategoryMap.get(l.category) ?? { total: 0, qty: 0 };
          cur.total = round2(cur.total + l.unitPrice * l.qty);
          cur.qty += l.qty;
          byCategoryMap.set(l.category, cur);
        }
      }
      return {
        date,
        orders: withLines,
        summary: {
          total: round2(done.reduce((s, o) => s + o.total, 0)),
          count: done.length,
          cancelled: rows.filter((o) => o.status === "cancelled").length,
          byPayment: [...byPaymentMap.entries()].map(([method, v]) => ({ method, ...v })),
          byCategory: [...byCategoryMap.entries()]
            .map(([category, v]) => ({ category, ...v }))
            .sort((a, b) => b.total - a.total),
        },
      };
    },
  }),

  setOrderStatus: defineAction({
    description:
      "Cancels an order (returning its recipe ingredients to stock) or restores a cancelled order (deducting them again).",
    request: z.object({
      id: z.number().int().positive(),
      status: z.enum(["completed", "cancelled"]),
      actor: z.string().trim().max(60).default(""),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.orders).where(eq(schema.orders.id, args.id));
      const order = rows[0];
      if (!order) throw new Error("الطلب غير موجود");
      if (order.status === args.status) return { ok: true };
      const consumed = await db
        .select()
        .from(schema.stockMovements)
        .where(and(eq(schema.stockMovements.orderId, args.id), eq(schema.stockMovements.kind, "consumption")));
      const factor = args.status === "cancelled" ? 1 : -1;
      const statements: BatchItem<"sqlite">[] = [
        db.update(schema.orders).set({ status: args.status }).where(eq(schema.orders.id, args.id)),
      ];
      // Ready-stock products go back on the shelf (or off it again on restore).
      const lines = await db
        .select()
        .from(schema.orderLines)
        .where(eq(schema.orderLines.orderId, args.id));
      for (const line of lines) {
        if (line.menuItemId == null) continue;
        const itemRows = await db
          .select()
          .from(schema.menuItems)
          .where(eq(schema.menuItems.id, line.menuItemId));
        const item = itemRows[0];
        if (item && item.stockQty != null) {
          statements.push(
            db
              .update(schema.menuItems)
              .set({ stockQty: round2(item.stockQty + line.qty * factor) })
              .where(eq(schema.menuItems.id, item.id)),
          );
        }
      }
      for (const move of consumed) {
        const invRows = await db
          .select()
          .from(schema.inventoryItems)
          .where(eq(schema.inventoryItems.id, move.inventoryId));
        const inv = invRows[0];
        if (!inv) continue;
        const delta = -move.qtyDelta * factor;
        statements.push(
          db
            .update(schema.inventoryItems)
            .set({ qty: round2(inv.qty + delta) })
            .where(eq(schema.inventoryItems.id, inv.id)),
        );
        statements.push(
          db.insert(schema.stockMovements).values({
            inventoryId: inv.id,
            kind: args.status === "cancelled" ? "return" : "consumption",
            qtyDelta: delta,
            note: args.status === "cancelled" ? `إلغاء طلب #${order.number}` : `استعادة طلب #${order.number}`,
            orderId: order.id,
          }),
        );
      }
      const [first, ...rest] = statements;
      if (first) await db.batch([first, ...rest]);
      if (order.paymentMethod === "credit" && order.creditCustomerId) {
        await db.insert(schema.creditTransactions).values({
          customerId: order.creditCustomerId,
          kind: args.status === "cancelled" ? "payment" : "charge",
          amount: order.total,
          orderId: order.id,
          method: "credit",
          note: args.status === "cancelled" ? `إلغاء فاتورة آجل #${order.number}` : `استعادة فاتورة آجل #${order.number}`,
          actor: args.actor,
        });
      }
      // Loyalty stamp follows the invoice: cancel removes it, restore re-adds.
      if (order.customerPhone) {
        const events = await db
          .select()
          .from(schema.loyaltyEvents)
          .where(eq(schema.loyaltyEvents.orderId, order.id));
        const net = events.reduce((sum, e) => sum + e.delta, 0);
        const want = args.status === "cancelled" ? 0 : 1;
        if (net !== want && events[0]) {
          const delta = want - net;
          const [cust] = await db
            .select()
            .from(schema.customers)
            .where(eq(schema.customers.id, events[0].customerId));
          if (cust) {
            await db
              .update(schema.customers)
              .set({ loyaltyStamps: Math.max(0, cust.loyaltyStamps + delta) })
              .where(eq(schema.customers.id, cust.id));
            await db.insert(schema.loyaltyEvents).values({
              customerId: cust.id,
              orderId: order.id,
              delta,
              kind: "reversal",
              note: args.status === "cancelled" ? `إلغاء طلب #${order.number}` : `استعادة طلب #${order.number}`,
              actor: args.actor,
            });
            await syncGoogleWallet(ctx, { ...cust, loyaltyStamps: Math.max(0, cust.loyaltyStamps + delta) });
          }
        }
      }
      await audit(
        ctx,
        args.actor,
        args.status === "cancelled" ? "إلغاء فاتورة" : "استعادة فاتورة",
        `طلب #${order.number} · ${order.total} جنيه`,
      );
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  getQueue: defineAction({
    description:
      "Lists today's pickup queue: new self-orders, orders being prepared, and orders ready for pickup, oldest first.",
    request: z.object({}),
    response: z.object({ orders: z.array(orderShape) }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.orders)
        .where(
          and(
            eq(schema.orders.status, "completed"),
            inArray(schema.orders.prepStatus, ["new", "preparing", "ready"]),
          ),
        )
        .orderBy(asc(schema.orders.id));
      return { orders: await ordersWithLines(ctx, rows) };
    },
  }),

  getOrderStatus: defineAction({
    description:
      "Public pickup-status check for one self-order from the menu: returns only the pickup number and preparation stage, no names, items, or totals.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({
      number: z.number(),
      prepStatus: z.enum(["new", "preparing", "ready", "done", "cancelled"]),
      loyalty: loyaltyShape.nullable(),
      total: z.number(),
      discount: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.orders)
        .where(eq(schema.orders.id, args.id));
      const order = rows[0];
      if (!order) throw new Error("الطلب غير موجود");
      const prepStatus =
        order.status === "cancelled"
          ? "cancelled"
          : (order.prepStatus as "new" | "preparing" | "ready" | "done");
      let loyalty: z.infer<typeof loyaltyShape> | null = null;
      if (order.customerPhone) {
        const [cust] = await db
          .select()
          .from(schema.customers)
          .where(eq(schema.customers.phone, order.customerPhone));
        if (cust) loyalty = loyaltyView(cust.loyaltyStamps, await loyaltySettingsRow(ctx), cust.phoneVerified === 1);
      }
      return { number: order.number, prepStatus, loyalty, total: order.total, discount: order.discount };
    },
  }),

  setPrepStatus: defineAction({
    description: "Moves a pickup order along: new to preparing, preparing to ready, ready to done (picked up).",
    request: z.object({
      id: z.number().int().positive(),
      prepStatus: z.enum(["new", "preparing", "ready", "done"]),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const [before] = await db.select().from(schema.orders).where(eq(schema.orders.id, args.id));
      await db
        .update(schema.orders)
        .set({ prepStatus: args.prepStatus })
        .where(eq(schema.orders.id, args.id));
      if (before && args.prepStatus === "ready" && before.prepStatus !== "ready") {
        await notifyOrderReady(ctx, before);
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setPaymentStatus: defineAction({
    description:
      "Marks an order paid at the counter (cash, card, or InstaPay) or back to unpaid; paid cash enters the drawer expectation.",
    request: z.object({
      id: z.number().int().positive(),
      paid: z.boolean(),
      actor: z.string().trim().max(60).default(""),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.orders).where(eq(schema.orders.id, args.id));
      const order = rows[0];
      if (!order) throw new Error("الطلب غير موجود");
      await db
        .update(schema.orders)
        .set({
          paymentStatus: args.paid ? "paid" : "unpaid",
          paidAmount: args.paid && order.paymentMethod === "cash" ? order.total : order.paidAmount,
        })
        .where(eq(schema.orders.id, args.id));
      await audit(ctx, args.actor, args.paid ? "تأكيد دفع" : "إلغاء دفع", `طلب #${order.number} · ${order.total} جنيه`);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setOutOfStock: defineAction({
    description:
      "Staff marks a menu item or a raw material as out ('خلصت الخامة') so it becomes unavailable in ordering and raises a manager alert, or marks it back in stock.",
    request: z.object({
      menuItemId: z.number().int().positive().nullable().default(null),
      inventoryId: z.number().int().positive().nullable().default(null),
      out: z.boolean(),
      actor: z.string().trim().max(60).default(""),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      if (args.menuItemId) {
        await db
          .update(schema.menuItems)
          .set({ outOfStock: args.out ? 1 : 0 })
          .where(eq(schema.menuItems.id, args.menuItemId));
      }
      if (args.inventoryId) {
        await db
          .update(schema.inventoryItems)
          .set({ outOfStock: args.out ? 1 : 0 })
          .where(eq(schema.inventoryItems.id, args.inventoryId));
      }
      await audit(ctx, args.actor, args.out ? "خلصت الخامة" : "رجعت الخامة", args.menuItemId ? `صنف #${args.menuItemId}` : `خامة #${args.inventoryId}`);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setRating: defineAction({
    description: "Saves the customer's 1-5 star rating given after pickup on the ready screen.",
    request: z.object({ id: z.number().int().positive(), rating: z.number().int().min(1).max(5) }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await db.update(schema.orders).set({ rating: args.rating }).where(eq(schema.orders.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  getShift: defineAction({
    description: "Returns the currently open shift with its drawer reconciliation, plus recent closed shifts.",
    request: z.object({}),
    response: z.object({
      current: shiftShape.nullable(),
      history: z.array(shiftShape),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const current = await openShiftRow(ctx);
      const closed = await db
        .select()
        .from(schema.shifts)
        .where(eq(schema.shifts.status, "closed"))
        .orderBy(desc(schema.shifts.id))
        .limit(10);
      const history: z.infer<typeof shiftShape>[] = [];
      for (const s of closed) history.push(await loadShiftView(ctx, s));
      return { current: current ? await loadShiftView(ctx, current) : null, history };
    },
  }),

  openShift: defineAction({
    description: "Opens a new drawer shift with the counted opening float.",
    request: z.object({
      openingFloat: z.number().min(0).max(10000000),
      cashier: z.string().trim().max(60).default(""),
      openingChecklist: z.string().max(2000).default(""),
    }),
    response: z.object({ shift: shiftShape }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const existing = await openShiftRow(ctx);
      if (existing) throw new Error("توجد وردية مفتوحة بالفعل — أغلقها أولًا");
      const inserted = await db
        .insert(schema.shifts)
        .values({
          openingFloat: args.openingFloat,
          status: "open",
          openedBy: args.cashier,
          openingChecklist: args.openingChecklist,
        })
        .returning();
      const shift = inserted[0];
      if (!shift) throw new Error("تعذّر فتح الوردية");
      // Opening the shift clocks the cashier in automatically.
      if (args.cashier) {
        const att = await db
          .select()
          .from(schema.attendance)
          .where(eq(schema.attendance.staffName, args.cashier))
          .orderBy(desc(schema.attendance.id))
          .limit(1);
        if (!att[0] || att[0].clockOut) {
          await db.insert(schema.attendance).values({ staffName: args.cashier });
        }
      }
      await audit(ctx, args.cashier, "فتح وردية", `رصيد افتتاحي ${args.openingFloat} جنيه`);
      ctx.invalidateQueries();
      return { shift: await loadShiftView(ctx, shift) };
    },
  }),

  addCashMovement: defineAction({
    description: "Records money taken out of the drawer (expense) or added to it (cash in) during the open shift.",
    request: z.object({
      kind: z.enum(["expense", "cash_in"]),
      amount: z.number().positive().max(10000000),
      note: z.string().trim().max(200).default(""),
      actor: z.string().trim().max(60).default(""),
    }),
    response: z.object({ shift: shiftShape }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const shift = await openShiftRow(ctx);
      if (!shift) throw new Error("لا توجد وردية مفتوحة");
      await db.insert(schema.cashMovements).values({
        shiftId: shift.id,
        kind: args.kind,
        amount: args.amount,
        note: args.note,
      });
      await audit(ctx, args.actor, args.kind === "expense" ? "مصروف من الدرج" : "إيداع في الدرج", `${args.amount} جنيه${args.note ? ` · ${args.note}` : ""}`);
      ctx.invalidateQueries();
      return { shift: await loadShiftView(ctx, shift) };
    },
  }),

  countCash: defineAction({
    description:
      "Saves the actual counted drawer cash for the open shift and returns the expected cash and the shortage/surplus variance.",
    request: z.object({
      countedCash: z.number().min(0).max(10000000),
      actor: z.string().trim().max(60).default(""),
    }),
    response: z.object({ shift: shiftShape }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const shift = await openShiftRow(ctx);
      if (!shift) throw new Error("لا توجد وردية مفتوحة");
      await db
        .update(schema.shifts)
        .set({ countedCash: args.countedCash })
        .where(eq(schema.shifts.id, shift.id));
      const updated = { ...shift, countedCash: args.countedCash };
      const view = await loadShiftView(ctx, updated);
      await audit(
        ctx,
        args.actor,
        "عدّ الدرج",
        `المعدود ${args.countedCash} · المتوقع ${view.expectedCash}${view.variance != null && view.variance < 0 ? ` · عجز ${Math.abs(view.variance)}` : ""}`,
      );
      ctx.invalidateQueries();
      return { shift: view };
    },
  }),

  closeShift: defineAction({
    description: "Closes the open shift, freezing its final drawer reconciliation and recording who closed it.",
    request: z.object({
      cashier: z.string().trim().max(60).default(""),
      handoverNote: z.string().trim().max(500).default(""),
      closingChecklist: z.string().max(2000).default(""),
    }),
    response: z.object({ shift: shiftShape }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const shift = await openShiftRow(ctx);
      if (!shift) throw new Error("لا توجد وردية مفتوحة");
      const closedAt = new Date();
      await db
        .update(schema.shifts)
        .set({
          status: "closed",
          closedAt,
          closedBy: args.cashier,
          handoverNote: args.handoverNote,
          closingChecklist: args.closingChecklist,
        })
        .where(eq(schema.shifts.id, shift.id));
      // Closing the shift clocks out and finalizes hours/pay for the day.
      if (args.cashier) {
        const att = await db
          .select()
          .from(schema.attendance)
          .where(eq(schema.attendance.staffName, args.cashier))
          .orderBy(desc(schema.attendance.id))
          .limit(1);
        if (att[0] && !att[0].clockOut) {
          await db
            .update(schema.attendance)
            .set({ clockOut: closedAt })
            .where(eq(schema.attendance.id, att[0].id));
        }
      }
      const view = await loadShiftView(ctx, {
        ...shift,
        status: "closed",
        closedAt,
        closedBy: args.cashier,
        handoverNote: args.handoverNote,
        closingChecklist: args.closingChecklist,
      });
      await audit(
        ctx,
        args.cashier,
        "قفل وردية",
        view.variance == null ? "من غير عدّ" : view.variance < 0 ? `عجز ${Math.abs(view.variance)} جنيه` : view.variance > 0 ? `زيادة ${view.variance} جنيه` : "الدرج مطابق",
      );
      ctx.invalidateQueries();
      return { shift: view };
    },
  }),

  getInventory: defineAction({
    description: "Lists raw-material stock with levels and values, recent stock movements, and all item recipes.",
    request: z.object({}),
    response: z.object({
      items: z.array(inventoryItemShape),
      totalValue: z.number(),
      movements: z.array(
        z.object({
          id: z.number(),
          inventoryId: z.number(),
          itemName: z.string(),
          kind: z.string(),
          qtyDelta: z.number(),
          note: z.string(),
          createdAt: z.string(),
        }),
      ),
      recipes: z.array(
        z.object({
          menuItemId: z.number(),
          lines: z.array(z.object({ inventoryId: z.number(), qtyPerUnit: z.number() })),
        }),
      ),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const items = await inventoryView(ctx);
      const moves = await db
        .select()
        .from(schema.stockMovements)
        .orderBy(desc(schema.stockMovements.id))
        .limit(40);
      const nameById = new Map(items.map((i) => [i.id, i.name]));
      const allInv = await db.select().from(schema.inventoryItems);
      for (const i of allInv) nameById.set(i.id, i.name);
      const recipeRows = await db.select().from(schema.recipes).orderBy(asc(schema.recipes.id));
      const recipeMap = new Map<number, { inventoryId: number; qtyPerUnit: number }[]>();
      for (const r of recipeRows) {
        const arr = recipeMap.get(r.menuItemId) ?? [];
        arr.push({ inventoryId: r.inventoryId, qtyPerUnit: r.qtyPerUnit });
        recipeMap.set(r.menuItemId, arr);
      }
      return {
        items,
        totalValue: round2(items.reduce((s, i) => s + i.value, 0)),
        movements: moves.map((m) => ({
          id: m.id,
          inventoryId: m.inventoryId,
          itemName: nameById.get(m.inventoryId) ?? "—",
          kind: m.kind,
          qtyDelta: m.qtyDelta,
          note: m.note,
          createdAt: m.createdAt.toISOString(),
        })),
        recipes: [...recipeMap.entries()].map(([menuItemId, lines]) => ({ menuItemId, lines })),
      };
    },
  }),

  saveInventoryItem: defineAction({
    description: "Adds a raw material or edits its name, unit, minimum level, and unit cost.",
    request: z.object({
      id: z.number().int().positive().nullable().default(null),
      name: z.string().trim().min(1).max(120),
      unit: z.string().trim().min(1).max(30),
      minLevel: z.number().min(0).max(1000000),
      costPerUnit: z.number().min(0).max(1000000),
      expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null),
      supplierPhone: z.string().trim().max(20).default(""),
    }),
    response: z.object({ item: inventoryItemShape }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      let row: typeof schema.inventoryItems.$inferSelect | undefined;
      if (args.id) {
        const updated = await db
          .update(schema.inventoryItems)
          .set({ name: args.name, unit: args.unit, minLevel: args.minLevel, costPerUnit: args.costPerUnit, expiryDate: args.expiryDate, supplierPhone: args.supplierPhone })
          .where(eq(schema.inventoryItems.id, args.id))
          .returning();
        row = updated[0];
      } else {
        const inserted = await db
          .insert(schema.inventoryItems)
          .values({ name: args.name, unit: args.unit, minLevel: args.minLevel, costPerUnit: args.costPerUnit, expiryDate: args.expiryDate, supplierPhone: args.supplierPhone, qty: 0 })
          .returning();
        row = inserted[0];
      }
      if (!row) throw new Error("تعذّر حفظ الخامة");
      ctx.invalidateQueries();
      return {
        item: {
          id: row.id,
          name: row.name,
          unit: row.unit,
          qty: row.qty,
          minLevel: row.minLevel,
          costPerUnit: row.costPerUnit,
          value: round2(row.qty * row.costPerUnit),
          status: row.outOfStock === 1 ? "out" : stockStatus(row.qty, row.minLevel),
          outOfStock: row.outOfStock === 1,
          expiryDate: row.expiryDate,
          supplierPhone: row.supplierPhone,
        },
      };
    },
  }),

  adjustStock: defineAction({
    description:
      "Records a stock movement for a raw material: a purchase adds quantity, waste subtracts it, and a correction sets the counted quantity.",
    request: z.object({
      inventoryId: z.number().int().positive(),
      kind: z.enum(["purchase", "waste", "correction"]),
      qty: z.number().min(0).max(1000000),
      note: z.string().trim().max(200).default(""),
      actor: z.string().trim().max(60).default(""),
    }),
    response: z.object({ item: inventoryItemShape }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.inventoryItems)
        .where(eq(schema.inventoryItems.id, args.inventoryId));
      const item = rows[0];
      if (!item) throw new Error("الخامة غير موجودة");
      let newQty: number;
      let delta: number;
      if (args.kind === "purchase") {
        delta = args.qty;
        newQty = round2(item.qty + args.qty);
      } else if (args.kind === "waste") {
        delta = -args.qty;
        newQty = round2(item.qty - args.qty);
      } else {
        newQty = args.qty;
        delta = round2(args.qty - item.qty);
      }
      await db.batch([
        db.update(schema.inventoryItems).set({ qty: newQty }).where(eq(schema.inventoryItems.id, item.id)),
        db.insert(schema.stockMovements).values({
          inventoryId: item.id,
          kind: args.kind,
          qtyDelta: delta,
          note: args.note,
        }),
      ]);
      await audit(ctx, args.actor, args.kind === "purchase" ? "شراء خامة" : args.kind === "waste" ? "هالك خامة" : "جرد خامة", `${item.name}: ${item.qty} ← ${newQty} ${item.unit}`);
      ctx.invalidateQueries();
      return {
        item: {
          id: item.id,
          name: item.name,
          unit: item.unit,
          qty: newQty,
          minLevel: item.minLevel,
          costPerUnit: item.costPerUnit,
          value: round2(newQty * item.costPerUnit),
          status: item.outOfStock === 1 ? "out" : stockStatus(newQty, item.minLevel),
          outOfStock: item.outOfStock === 1,
          expiryDate: item.expiryDate,
          supplierPhone: item.supplierPhone,
        },
      };
    },
  }),

  saveRecipe: defineAction({
    description: "Replaces the ingredient recipe of one menu item, used for automatic stock deduction on each sale.",
    request: z.object({
      menuItemId: z.number().int().positive(),
      lines: z
        .array(z.object({ inventoryId: z.number().int().positive(), qtyPerUnit: z.number().positive().max(100000) }))
        .max(30),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const statements: BatchItem<"sqlite">[] = [
        db.delete(schema.recipes).where(eq(schema.recipes.menuItemId, args.menuItemId)),
        ...args.lines.map((l) =>
          db.insert(schema.recipes).values({
            menuItemId: args.menuItemId,
            inventoryId: l.inventoryId,
            qtyPerUnit: l.qtyPerUnit,
          }),
        ),
      ];
      const [first, ...rest] = statements;
      if (first) await db.batch([first, ...rest]);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  getAuditLog: defineAction({
    description: "Returns the append-only audit log (who did what, when), newest first. Entries cannot be edited or deleted.",
    request: z.object({ limit: z.number().int().min(1).max(500).default(200) }),
    response: z.object({
      entries: z.array(
        z.object({
          id: z.number(),
          actor: z.string(),
          action: z.string(),
          details: z.string(),
          createdAt: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.auditLog)
        .orderBy(desc(schema.auditLog.id))
        .limit(args.limit);
      return {
        entries: rows.map((r) => ({
          id: r.id,
          actor: r.actor,
          action: r.action,
          details: r.details,
          createdAt: r.createdAt.toISOString(),
        })),
      };
    },
  }),

  exportDay: defineAction({
    description:
      "Daily backup export: all orders of one Cairo day plus current raw-material inventory, for download as a file.",
    request: z.object({
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null),
      actor: z.string().trim().max(60).default(""),
    }),
    response: z.object({
      date: z.string(),
      exportedAt: z.string(),
      orders: z.array(orderShape),
      inventory: z.array(inventoryItemShape),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const date = args.date ?? cairoToday();
      const { start, end } = dayRange(date);
      const rows = await db
        .select()
        .from(schema.orders)
        .where(and(gte(schema.orders.createdAt, start), lt(schema.orders.createdAt, end)))
        .orderBy(asc(schema.orders.id));
      await audit(ctx, args.actor, "تصدير نسخة يومية", date);
      return {
        date,
        exportedAt: new Date().toISOString(),
        orders: await ordersWithLines(ctx, rows),
        inventory: await inventoryView(ctx),
      };
    },
  }),

  listCustomers: defineAction({
    description:
      "Lists loyalty-card customers by phone with stamps, reward progress, order count, total spent, offers opt-in, and recent history, plus the loyalty settings.",
    request: z.object({}),
    response: z.object({
      settings: z.object({ stampsNeeded: z.number(), rewardText: z.string() }),
      smsConfigured: z.boolean(),
      smsCostPerMessage: z.number(),
      customers: z.array(
        z.object({
          id: z.number(),
          phone: z.string(),
          name: z.string(),
          optInOffers: z.boolean(),
          stamps: z.number(),
          rewardsRedeemed: z.number(),
          rewardReady: z.boolean(),
          phoneVerified: z.boolean(),
          verifyCode: z.string(),
          hasPush: z.boolean(),
          points: z.number(),
          ordersCount: z.number(),
          totalSpent: z.number(),
          history: z.array(
            z.object({
              id: z.number(),
              number: z.number(),
              total: z.number(),
              createdAt: z.string(),
              items: z.string(),
            }),
          ),
        }),
      ),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const custs = await db.select().from(schema.customers).orderBy(desc(schema.customers.id));
      const paid = await db
        .select()
        .from(schema.orders)
        .where(and(eq(schema.orders.status, "completed"), eq(schema.orders.paymentStatus, "paid")))
        .orderBy(desc(schema.orders.id));
      const withLines = await ordersWithLines(ctx, paid);
      const settings = await loyaltySettingsRow(ctx);
      const pushSubs = await db.select().from(schema.pushSubscriptions);
      const pushPhones = new Set(pushSubs.map((sub) => sub.phone).filter(Boolean));
      const pushCustomerIds = new Set(
        pushSubs.map((sub) => sub.customerId).filter((id): id is number => id != null),
      );
      return {
        settings: { stampsNeeded: settings.stampsNeeded, rewardText: settings.rewardText },
        smsConfigured: smsConfigured(ctx),
        smsCostPerMessage: Number(ctx.env?.SMS_COST_PER_MESSAGE ?? 0.3) || 0.3,
        customers: custs.map((c) => {
          const mine = withLines.filter((o) => o.customerPhone === c.phone);
          const totalSpent = round2(mine.reduce((sum, o) => sum + o.total, 0));
          return {
            id: c.id,
            phone: c.phone,
            name: c.name,
            optInOffers: c.optInOffers === 1,
            stamps: c.loyaltyStamps,
            rewardsRedeemed: c.loyaltyRewards,
            rewardReady: c.loyaltyStamps >= settings.stampsNeeded,
            phoneVerified: c.phoneVerified === 1,
            verifyCode:
              c.phoneVerified === 1 ||
              !c.verifyCodePlain ||
              !c.verifyExpiresAt ||
              c.verifyExpiresAt.getTime() < Date.now()
                ? ""
                : c.verifyCodePlain,
            hasPush: pushPhones.has(c.phone) || pushCustomerIds.has(c.id),
            points: Math.floor(totalSpent / 10),
            ordersCount: mine.length,
            totalSpent,
            history: mine.slice(0, 10).map((o) => ({
              id: o.id,
              number: o.number,
              total: o.total,
              createdAt: o.createdAt,
              items: o.lines.map((l) => `${l.nameAr} × ${l.qty}`).join(" · "),
            })),
          };
        }),
      };
    },
  }),

  setCustomerOptIn: defineAction({
    description: "Sets whether a customer opted in to receiving offers.",
    request: z.object({ id: z.number().int().positive(), optIn: z.boolean() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.customers)
        .set({ optInOffers: args.optIn ? 1 : 0 })
        .where(eq(schema.customers.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  updateLoyaltySettings: defineAction({
    description:
      "Manager-only: sets how many stamps complete the loyalty card and what the reward is (default 5 stamps = the 6th cup free).",
    request: z.object({
      stampsNeeded: z.number().int().min(2).max(50),
      rewardText: z.string().trim().min(2).max(80),
      actor: z.string().max(60).default(""),
      managerPin: z.string().max(10).default(""),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      await requireManager(ctx, args.managerPin);
      const db = ctx.db<typeof schema>();
      await loyaltySettingsRow(ctx);
      await db
        .update(schema.loyaltySettings)
        .set({ stampsNeeded: args.stampsNeeded, rewardText: args.rewardText })
        .where(eq(schema.loyaltySettings.id, 1));
      await audit(ctx, args.actor, "إعدادات اللويالتي", `${args.stampsNeeded} علامات = ${args.rewardText}`);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  adjustLoyaltyStamps: defineAction({
    description:
      "Sets a customer's loyalty stamps to an exact number (correction or reset to zero). Logged in the audit trail.",
    request: z.object({
      id: z.number().int().positive(),
      stamps: z.number().int().min(0).max(999),
      actor: z.string().max(60).default(""),
    }),
    response: z.object({ ok: z.literal(true), stamps: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [cust] = await db.select().from(schema.customers).where(eq(schema.customers.id, args.id));
      if (!cust) throw new Error("العميل غير موجود");
      const delta = args.stamps - cust.loyaltyStamps;
      await db
        .update(schema.customers)
        .set({ loyaltyStamps: args.stamps })
        .where(eq(schema.customers.id, cust.id));
      if (delta !== 0) {
        await db.insert(schema.loyaltyEvents).values({
          customerId: cust.id,
          delta,
          kind: "manual",
          note: `تعديل يدوي: ${cust.loyaltyStamps} ← ${args.stamps}`,
          actor: args.actor,
        });
      }
      await syncGoogleWallet(ctx, { ...cust, loyaltyStamps: args.stamps });
      await audit(ctx, args.actor, "تعديل علامات لويالتي", `${cust.name || cust.phone}: ${cust.loyaltyStamps} ← ${args.stamps}`);
      ctx.invalidateQueries();
      return { ok: true as const, stamps: args.stamps };
    },
  }),

  redeemLoyaltyReward: defineAction({
    description:
      "Redeems a completed loyalty card: subtracts the needed stamps (keeping any extra), counts the reward, and logs it.",
    request: z.object({
      id: z.number().int().positive(),
      actor: z.string().max(60).default(""),
    }),
    response: z.object({ ok: z.literal(true), stamps: z.number(), rewardText: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const settings = await loyaltySettingsRow(ctx);
      const [cust] = await db.select().from(schema.customers).where(eq(schema.customers.id, args.id));
      if (!cust) throw new Error("العميل غير موجود");
      if (cust.loyaltyStamps < settings.stampsNeeded) {
        throw new Error(`الكارت لسه ما كملش: ${cust.loyaltyStamps} من ${settings.stampsNeeded} علامات`);
      }
      const stamps = cust.loyaltyStamps - settings.stampsNeeded;
      await db
        .update(schema.customers)
        .set({ loyaltyStamps: stamps, loyaltyRewards: cust.loyaltyRewards + 1 })
        .where(eq(schema.customers.id, cust.id));
      await db.insert(schema.loyaltyEvents).values({
        customerId: cust.id,
        delta: -settings.stampsNeeded,
        kind: "redeem",
        note: `صرف مكافأة: ${settings.rewardText}`,
        actor: args.actor,
      });
      await syncGoogleWallet(ctx, { ...cust, loyaltyStamps: stamps });
      await audit(ctx, args.actor, "صرف مكافأة لويالتي", `${cust.name || cust.phone} · ${settings.rewardText} · باقي ${stamps} علامة`);
      ctx.invalidateQueries();
      return { ok: true as const, stamps, rewardText: settings.rewardText };
    },
  }),

  getGoogleWalletLink: defineAction({
    description:
      "Returns a signed Add to Google Wallet link for a verified loyalty customer's Android pass, creating/updating the pass with current stamps. configured=false until the Google Wallet issuer secrets are set.",
    request: z.object({ phone: z.string().trim().max(20) }),
    response: z.object({
      configured: z.boolean(),
      saveUrl: z.string().nullable(),
      message: z.string(),
    }),
    async handler(ctx, args) {
      const cfg = gwConfig(ctx.env);
      if (!cfg) {
        return {
          configured: false,
          saveUrl: null,
          message: "كارت Google Wallet لسه بيجهز — هيشتغل أول ما حساب العرّاب عند Google يتوافق عليه",
        };
      }
      const db = ctx.db<typeof schema>();
      const phone = normalizePhone(args.phone);
      const [cust] = await db.select().from(schema.customers).where(eq(schema.customers.phone, phone));
      if (!cust) throw new Error("الرقم ده مش مسجل — اطلب مرة برقمك الأول");
      if (cust.phoneVerified !== 1) {
        throw new Error("فعّل رقمك الأول بكود الكاشير عشان الكارت يتربط بيك");
      }
      const settings = await loyaltySettingsRow(ctx);
      const objectId = await upsertLoyaltyObject(cfg, cust, settings.stampsNeeded, settings.rewardText);
      return {
        configured: true,
        saveUrl: await saveLink(cfg, objectId),
        message: "دوس الزر وهيتضاف الكارت لمحفظة Google",
      };
    },
  }),

  requestPhoneVerification: defineAction({
    description:
      "Starts free phone verification for the loyalty card: generates a 4-digit code (30-minute expiry) that appears to the cashier in the loyalty list; the cashier tells it to the customer, who types it in the menu. No SMS is sent.",
    request: z.object({
      phone: z.string().trim().max(20),
      name: z.string().trim().max(60).default(""),
      optInOffers: z.boolean().default(false),
    }),
    response: z.object({
      alreadyVerified: z.boolean(),
      sent: z.boolean(),
      providerConfigured: z.boolean(),
      message: z.string(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const phone = normalizePhone(args.phone);
      if (!/^01[0-9]{9}$/.test(phone)) throw new Error("اكتب رقم موبايل صحيح من ١١ رقم يبدأ بـ01");
      let [cust] = await db.select().from(schema.customers).where(eq(schema.customers.phone, phone));
      if (!cust) {
        const [created] = await db
          .insert(schema.customers)
          .values({ phone, name: args.name, optInOffers: args.optInOffers ? 1 : 0 })
          .returning();
        cust = created;
      }
      if (!cust) throw new Error("تعذّر تسجيل الرقم");
      if (cust.phoneVerified === 1) {
        return { alreadyVerified: true, sent: false, providerConfigured: false, message: "رقمك متفعّل بالفعل ✓" };
      }
      await db
        .update(schema.customers)
        .set({
          name: args.name || cust.name,
          optInOffers: args.optInOffers ? 1 : cust.optInOffers,
        })
        .where(eq(schema.customers.id, cust.id));
      await ensureVerifyCode(ctx, cust);
      ctx.invalidateQueries();
      return {
        alreadyVerified: false,
        sent: false,
        providerConfigured: false,
        message: "الكود ظهر عند الكاشير — اطلبه منه واكتبه هنا قبل إرسال الطلب",
      };
    },
  }),

  verifyPhoneCode: defineAction({
    description:
      "Checks the 4-digit verification code (max 5 attempts, 10-minute expiry) and marks the phone verified so loyalty stamps and the first-order discount activate.",
    request: z.object({ phone: z.string().trim().max(20), code: z.string().trim().max(10) }),
    response: z.object({ ok: z.literal(true), loyalty: loyaltyShape }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const phone = normalizePhone(args.phone);
      const code = args.code.replace(/[٠-٩]/g, (c) => String("٠١٢٣٤٥٦٧٨٩".indexOf(c))).replace(/[^0-9]/g, "");
      const [cust] = await db.select().from(schema.customers).where(eq(schema.customers.phone, phone));
      if (!cust) throw new Error("الرقم ده مش مسجل — اطلب كود الأول");
      if (cust.phoneVerified === 1) {
        return { ok: true as const, loyalty: loyaltyView(cust.loyaltyStamps, await loyaltySettingsRow(ctx), true) };
      }
      if (!cust.verifyCodeHash || !cust.verifyExpiresAt || cust.verifyExpiresAt.getTime() < Date.now()) {
        throw new Error("الكود انتهت صلاحيته — اطلب كود جديد");
      }
      if (cust.verifyAttempts >= 5) throw new Error("محاولات كتير غلط — اطلب كود جديد");
      if ((await hashCode(phone, code)) !== cust.verifyCodeHash) {
        await db
          .update(schema.customers)
          .set({ verifyAttempts: cust.verifyAttempts + 1 })
          .where(eq(schema.customers.id, cust.id));
        throw new Error(`الكود غلط — باقي ${5 - cust.verifyAttempts - 1} محاولات`);
      }
      await db
        .update(schema.customers)
        .set({ phoneVerified: 1, verifyCodeHash: "", verifyCodePlain: "", verifyAttempts: 0 })
        .where(eq(schema.customers.id, cust.id));
      const stamps = await creditLatestOrderOnVerify(ctx, cust);
      const settings = await loyaltySettingsRow(ctx);
      if (cust.loyaltyStamps < settings.stampsNeeded && stamps >= settings.stampsNeeded) {
        await notifyLoyaltyComplete(ctx, phone, settings.rewardText);
      }
      await audit(ctx, cust.name || phone, "تفعيل رقم لويالتي", phone);
      ctx.invalidateQueries();
      return { ok: true as const, loyalty: loyaltyView(stamps, await loyaltySettingsRow(ctx), true) };
    },
  }),

  setCustomerVerified: defineAction({
    description:
      "Staff verifies a customer's phone in person at the counter (free alternative while no SMS provider is connected), or un-verifies it.",
    request: z.object({
      id: z.number().int().positive(),
      verified: z.boolean(),
      actor: z.string().max(60).default(""),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const [cust] = await db.select().from(schema.customers).where(eq(schema.customers.id, args.id));
      if (!cust) throw new Error("العميل غير موجود");
      await db
        .update(schema.customers)
        .set({ phoneVerified: args.verified ? 1 : 0, verifyCodeHash: "", verifyCodePlain: "" })
        .where(eq(schema.customers.id, cust.id));
      if (args.verified) {
        const stamps = await creditLatestOrderOnVerify(ctx, cust);
        const settings = await loyaltySettingsRow(ctx);
        if (cust.loyaltyStamps < settings.stampsNeeded && stamps >= settings.stampsNeeded) {
          await notifyLoyaltyComplete(ctx, cust.phone, settings.rewardText);
        }
      }
      await audit(ctx, args.actor, args.verified ? "تفعيل رقم يدوي" : "إلغاء تفعيل رقم", `${cust.name || cust.phone} · ${cust.phone}`);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  sendBulkSms: defineAction({
    description:
      "Sends one SMS text via the configured paid SMS provider (Worker secrets SMS_PROVIDER_URL / SMS_API_KEY / SMS_SENDER) to selected loyalty customers who opted in to offers. Returns sent/failed counts and the estimated cost (SMS_COST_PER_MESSAGE, default 0.30 EGP per segment).",
    request: z.object({
      customerIds: z.array(z.number().int().positive()).min(1).max(500),
      text: z.string().trim().min(1).max(1000),
      actor: z.string().max(60).default(""),
    }),
    response: z.object({
      sent: z.number(),
      failed: z.number(),
      segments: z.number(),
      costEstimate: z.number(),
    }),
    async handler(ctx, args) {
      if (!smsConfigured(ctx)) {
        throw new Error(
          "خدمة SMS المدفوعة لسه مش مربوطة — سجّل عند مزود رسايل وحط رابط الإرسال والمفتاح في إعدادات السيرفر، أو استخدم الإرسال المجاني من جهازك",
        );
      }
      const db = ctx.db<typeof schema>();
      const custs = await db.select().from(schema.customers);
      const targets = custs.filter(
        (c) => args.customerIds.includes(c.id) && c.optInOffers === 1 && /^01[0-9]{9}$/.test(c.phone),
      );
      if (targets.length === 0) throw new Error("مفيش عملاء موافقين على العروض في المحددين");
      const unicode = /[^\x00-\x7F]/.test(args.text);
      const segments = Math.max(
        1,
        Math.ceil(args.text.length / (unicode ? (args.text.length <= 70 ? 70 : 67) : args.text.length <= 160 ? 160 : 153)),
      );
      const per = Number(ctx.env?.SMS_COST_PER_MESSAGE ?? 0.3) || 0.3;
      let sent = 0;
      let failed = 0;
      for (const c of targets) {
        try {
          await sendSms(ctx, c.phone, args.text);
          sent++;
        } catch {
          failed++;
        }
      }
      const costEstimate = round2(sent * segments * per);
      await audit(
        ctx,
        args.actor,
        "إرسال SMS جماعي",
        `${sent} رسالة · ${segments} جزء · تكلفة تقديرية ${costEstimate} جنيه${failed ? ` · فشل ${failed}` : ""}`,
      );
      ctx.invalidateQueries();
      return { sent, failed, segments, costEstimate };
    },
  }),


  getPushPublicKey: defineAction({
    description:
      "Public VAPID key the menu site needs to subscribe a customer browser to free Web Push notifications.",
    request: z.object({}),
    response: z.object({ publicKey: z.string() }),
    async handler(ctx) {
      const keys = await vapidKeys(ctx);
      return { publicKey: keys.publicKey };
    },
  }),

  subscribePush: defineAction({
    description:
      "Registers a customer's browser Web Push subscription from the menu, linked to their phone / loyalty customer / order. Free; used for order-ready, loyalty-complete and offer notifications.",
    request: z.object({
      endpoint: z.string().url().max(2000),
      p256dh: z.string().min(10).max(300),
      auth: z.string().min(5).max(100),
      phone: z.string().trim().max(20).default(""),
      orderId: z.number().int().positive().nullable().default(null),
      userAgent: z.string().max(300).default(""),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      if (!args.endpoint.startsWith("https://")) throw new Error("اشتراك إشعارات غير صالح");
      try {
        if (b64urlDecode(args.p256dh).length !== 65 || b64urlDecode(args.auth).length < 16) {
          throw new Error("bad keys");
        }
      } catch {
        throw new Error("اشتراك إشعارات غير صالح");
      }
      const db = ctx.db<typeof schema>();
      const phone = normalizePhone(args.phone);
      let customerId: number | null = null;
      if (/^01[0-9]{9}$/.test(phone)) {
        const [cust] = await db
          .select()
          .from(schema.customers)
          .where(eq(schema.customers.phone, phone));
        customerId = cust?.id ?? null;
      }
      const now = new Date();
      const [existing] = await db
        .select()
        .from(schema.pushSubscriptions)
        .where(eq(schema.pushSubscriptions.endpoint, args.endpoint));
      if (existing) {
        await db
          .update(schema.pushSubscriptions)
          .set({
            p256dh: args.p256dh,
            auth: args.auth,
            phone: phone || existing.phone,
            customerId: customerId ?? existing.customerId,
            orderId: args.orderId ?? existing.orderId,
            userAgent: args.userAgent || existing.userAgent,
            lastSeenAt: now,
          })
          .where(eq(schema.pushSubscriptions.id, existing.id));
      } else {
        await db.insert(schema.pushSubscriptions).values({
          endpoint: args.endpoint,
          p256dh: args.p256dh,
          auth: args.auth,
          phone,
          customerId,
          orderId: args.orderId,
          userAgent: args.userAgent,
          lastSeenAt: now,
        });
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  unsubscribePush: defineAction({
    description: "Removes a browser Web Push subscription (customer turned notifications off).",
    request: z.object({ endpoint: z.string().url().max(2000) }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.pushSubscriptions)
        .where(eq(schema.pushSubscriptions.endpoint, args.endpoint));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  sendPushOffer: defineAction({
    description:
      "Manager-only: sends a free Web Push offer notification to selected loyalty customers who subscribed to notifications from the menu. Returns sent/failed counts.",
    request: z.object({
      customerIds: z.array(z.number().int().positive()).min(1).max(1000),
      title: z.string().trim().min(1).max(80).default("عرض من العرّاب ☕"),
      text: z.string().trim().min(1).max(300),
      actor: z.string().max(60).default(""),
      managerPin: z.string().max(10).default(""),
    }),
    response: z.object({
      sent: z.number(),
      failed: z.number(),
      recipients: z.number(),
    }),
    async handler(ctx, args) {
      await requireManager(ctx, args.managerPin);
      const db = ctx.db<typeof schema>();
      const custs = await db.select().from(schema.customers);
      const targets = custs.filter((c) => args.customerIds.includes(c.id));
      const phones = new Set(targets.map((c) => c.phone));
      const ids = new Set(targets.map((c) => c.id));
      const allSubs = await db.select().from(schema.pushSubscriptions);
      const subs = allSubs.filter(
        (sub) => phones.has(sub.phone) || (sub.customerId != null && ids.has(sub.customerId)),
      );
      if (subs.length === 0) {
        throw new Error("المحددين لسه ما فعّلوش إشعارات الموقع من المنيو");
      }
      const result = await sendPushToSubs(ctx, subs, {
        title: args.title,
        body: args.text,
        url: "https://al3rrab.pages.dev/",
        tag: "offer",
      });
      await audit(
        ctx,
        args.actor,
        "إشعار عرض من الموقع",
        `${result.sent} إشعار وصل · ${subs.length} جهاز مشترك${result.failed ? ` · فشل ${result.failed}` : ""} · ${args.text}`,
      );
      ctx.invalidateQueries();
      return { sent: result.sent, failed: result.failed, recipients: subs.length };
    },
  }),

  clockIn: defineAction({
    description: "Clocks a staff member in, starting their live work timer.",
    request: z.object({ staffName: z.string().trim().min(1).max(60) }),
    response: z.object({ id: z.number(), clockIn: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.attendance)
        .where(eq(schema.attendance.staffName, args.staffName))
        .orderBy(desc(schema.attendance.id))
        .limit(1);
      if (rows[0] && !rows[0].clockOut) throw new Error("إنت مسجّل حضور بالفعل");
      const inserted = await db.insert(schema.attendance).values({ staffName: args.staffName }).returning();
      const row = inserted[0];
      if (!row) throw new Error("تعذّر تسجيل الحضور");
      await audit(ctx, args.staffName, "تسجيل حضور", "");
      ctx.invalidateQueries();
      return { id: row.id, clockIn: row.clockIn.toISOString() };
    },
  }),

  clockOut: defineAction({
    description: "Clocks a staff member out, closing their work timer for this shift.",
    request: z.object({ staffName: z.string().trim().min(1).max(60) }),
    response: z.object({ hours: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.attendance)
        .where(eq(schema.attendance.staffName, args.staffName))
        .orderBy(desc(schema.attendance.id))
        .limit(1);
      const row = rows[0];
      if (!row || row.clockOut) throw new Error("مفيش حضور مفتوح");
      const clockOut = new Date();
      await db.update(schema.attendance).set({ clockOut }).where(eq(schema.attendance.id, row.id));
      const hours = round2((clockOut.getTime() - row.clockIn.getTime()) / 3600000);
      await audit(ctx, args.staffName, "تسجيل انصراف", `${hours} ساعة`);
      ctx.invalidateQueries();
      return { hours };
    },
  }),

  getAttendance: defineAction({
    description:
      "Attendance entries with hours and overtime (over 9h per entry), plus per-staff totals for today and the last 7 days.",
    request: z.object({}),
    response: z.object({
      entries: z.array(
        z.object({
          id: z.number(),
          staffName: z.string(),
          clockIn: z.string(),
          clockOut: z.string().nullable(),
          hours: z.number(),
          overtime: z.number(),
        }),
      ),
      totals: z.array(
        z.object({
          staffName: z.string(),
          todayHours: z.number(),
          weekHours: z.number(),
          weekOvertime: z.number(),
        }),
      ),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.attendance).orderBy(desc(schema.attendance.id)).limit(200);
      const now = Date.now();
      const { start: todayStart } = dayRange(cairoToday());
      const weekStart = todayStart.getTime() - 6 * 86400000;
      const entries = rows.map((r) => {
        const end = r.clockOut ? r.clockOut.getTime() : now;
        const hours = round2((end - r.clockIn.getTime()) / 3600000);
        return {
          id: r.id,
          staffName: r.staffName,
          clockIn: r.clockIn.toISOString(),
          clockOut: r.clockOut ? r.clockOut.toISOString() : null,
          hours,
          overtime: round2(Math.max(0, hours - 9)),
        };
      });
      const byStaff = new Map<string, { todayHours: number; weekHours: number; weekOvertime: number }>();
      for (const r of rows) {
        const end = r.clockOut ? r.clockOut.getTime() : now;
        const hours = (end - r.clockIn.getTime()) / 3600000;
        const cur = byStaff.get(r.staffName) ?? { todayHours: 0, weekHours: 0, weekOvertime: 0 };
        if (r.clockIn.getTime() >= todayStart.getTime()) cur.todayHours += hours;
        if (r.clockIn.getTime() >= weekStart) {
          cur.weekHours += hours;
          cur.weekOvertime += Math.max(0, hours - 9);
        }
        byStaff.set(r.staffName, cur);
      }
      return {
        entries,
        totals: [...byStaff.entries()].map(([staffName, v]) => ({
          staffName,
          todayHours: round2(v.todayHours),
          weekHours: round2(v.weekHours),
          weekOvertime: round2(v.weekOvertime),
        })),
      };
    },
  }),

  getPayroll: defineAction({
    description:
      "Monthly payroll per staff member: hours and overtime from attendance, wage by hourly/daily/monthly rate, bonuses, deductions, advances, net salary, and paid status.",
    request: z.object({ month: z.string().regex(/^\d{4}-\d{2}$/) }),
    response: z.object({
      month: z.string(),
      staff: z.array(
        z.object({
          staffName: z.string(),
          rateType: z.string(),
          rate: z.number(),
          overtimeMultiplier: z.number(),
          dailyHours: z.number(),
          workDaysMonth: z.number(),
          hourlyRate: z.number(),
          dailyRate: z.number(),
          scheduledStart: z.string(),
          lateMinutes: z.number(),
          lateDeduction: z.number(),
          hours: z.number(),
          overtimeHours: z.number(),
          days: z.number(),
          basePay: z.number(),
          overtimePay: z.number(),
          bonuses: z.number(),
          deductions: z.number(),
          advances: z.number(),
          net: z.number(),
          paid: z.boolean(),
          adjustments: z.array(
            z.object({ id: z.number(), kind: z.string(), amount: z.number(), note: z.string() }),
          ),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const start = cairoMidnight(`${args.month}-01`);
      const [y = 1970, m = 1] = args.month.split("-").map(Number);
      const end = cairoMidnight(
        m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`,
      );
      const att = await db
        .select()
        .from(schema.attendance)
        .where(and(gte(schema.attendance.clockIn, start), lt(schema.attendance.clockIn, end)));
      const rates = await db.select().from(schema.staffRates);
      const adjs = await db
        .select()
        .from(schema.payrollAdjustments)
        .where(eq(schema.payrollAdjustments.month, args.month))
        .orderBy(asc(schema.payrollAdjustments.id));
      const payments = await db
        .select()
        .from(schema.payrollPayments)
        .where(eq(schema.payrollPayments.month, args.month));
      const names = new Set<string>([
        ...att.map((a) => a.staffName),
        ...rates.map((r) => r.staffName),
        ...adjs.map((a) => a.staffName),
      ]);
      const now = Date.now();
      const staff = [...names].sort().map((staffName) => {
        const mine = att.filter((a) => a.staffName === staffName);
        const rateRowEarly = rates.find((r) => r.staffName === staffName);
        const dailyHours = rateRowEarly?.dailyHours ?? 9;
        let hours = 0;
        let overtimeHours = 0;
        const daySet = new Set<string>();
        for (const a of mine) {
          const h = ((a.clockOut ? a.clockOut.getTime() : now) - a.clockIn.getTime()) / 3600000;
          hours += h;
          overtimeHours += Math.max(0, h - dailyHours);
          daySet.add(
            new Intl.DateTimeFormat("en-CA", { timeZone: CAIRO, year: "numeric", month: "2-digit", day: "2-digit" }).format(a.clockIn),
          );
        }
        const rateRow = rates.find((r) => r.staffName === staffName);
        const rateType = rateRow?.rateType ?? "hourly";
        const rate = rateRow?.rate ?? 0;
        const mult = rateRow?.overtimeMultiplier ?? 1.5;
        const workDaysMonth = rateRow?.workDaysMonth ?? 26;
        const dailyRate =
          rateType === "monthly" ? rate / workDaysMonth : rateType === "daily" ? rate : rate * dailyHours;
        const hourlyRate = dailyHours > 0 ? dailyRate / dailyHours : 0;
        const regularHours = Math.max(0, hours - overtimeHours);
        let basePay = 0;
        let overtimePay = 0;
        if (rateType === "hourly") {
          basePay = regularHours * rate;
          overtimePay = overtimeHours * rate * mult;
        } else if (rateType === "daily") {
          basePay = daySet.size * rate;
          overtimePay = overtimeHours * hourlyRate * mult;
        } else {
          basePay = rate;
          overtimePay = overtimeHours * hourlyRate * mult;
        }
        const scheduledStart = rateRow?.scheduledStart ?? "";
        let lateMinutes = 0;
        if (scheduledStart) {
          const [sh = 0, sm = 0] = scheduledStart.split(":").map(Number);
          const timeFmt = new Intl.DateTimeFormat("en-US", {
            timeZone: CAIRO, hour: "numeric", minute: "numeric", hourCycle: "h23",
          });
          for (const a of mine) {
            const parts: Record<string, string> = {};
            for (const part of timeFmt.formatToParts(a.clockIn)) parts[part.type] = part.value;
            const inMin = Number(parts.hour) * 60 + Number(parts.minute);
            lateMinutes += Math.max(0, inMin - (sh * 60 + sm));
          }
        }
        const lateDeduction = round2((lateMinutes / 60) * hourlyRate);
        const myAdjs = adjs.filter((a) => a.staffName === staffName);
        const sum = (kind: string) =>
          round2(myAdjs.filter((a) => a.kind === kind).reduce((acc, a) => acc + a.amount, 0));
        const bonuses = sum("bonus");
        const deductions = sum("deduction");
        const advances = sum("advance");
        return {
          staffName,
          rateType,
          rate,
          overtimeMultiplier: mult,
          dailyHours,
          workDaysMonth,
          hourlyRate: round2(hourlyRate),
          dailyRate: round2(dailyRate),
          hours: round2(hours),
          overtimeHours: round2(overtimeHours),
          days: daySet.size,
          basePay: round2(basePay),
          overtimePay: round2(overtimePay),
          bonuses,
          deductions,
          advances,
          scheduledStart,
          lateMinutes,
          lateDeduction,
          net: round2(basePay + overtimePay + bonuses - deductions - advances - lateDeduction),
          paid: payments.some((pay) => pay.staffName === staffName),
          adjustments: myAdjs.map((a) => ({ id: a.id, kind: a.kind, amount: a.amount, note: a.note })),
        };
      });
      return { month: args.month, staff };
    },
  }),

  saveStaffRate: defineAction({
    description: "Sets a staff member's pay rate (hourly, daily, or monthly) and overtime multiplier.",
    request: z.object({
      staffName: z.string().trim().min(1).max(60),
      rateType: z.enum(["hourly", "daily", "monthly"]),
      rate: z.number().min(0).max(10000000),
      overtimeMultiplier: z.number().min(1).max(5).default(1.5),
      dailyHours: z.number().min(1).max(24).default(9),
      workDaysMonth: z.number().min(1).max(31).default(26),
      scheduledStart: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).or(z.literal("")).default(""),
      actor: z.string().trim().max(60).default(""),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const existing = await db
        .select()
        .from(schema.staffRates)
        .where(eq(schema.staffRates.staffName, args.staffName));
      if (existing[0]) {
        await db
          .update(schema.staffRates)
          .set({
            rateType: args.rateType,
            rate: args.rate,
            overtimeMultiplier: args.overtimeMultiplier,
            dailyHours: args.dailyHours,
            workDaysMonth: args.workDaysMonth,
            scheduledStart: args.scheduledStart,
          })
          .where(eq(schema.staffRates.id, existing[0].id));
      } else {
        await db.insert(schema.staffRates).values({
          staffName: args.staffName,
          rateType: args.rateType,
          rate: args.rate,
          overtimeMultiplier: args.overtimeMultiplier,
          dailyHours: args.dailyHours,
          workDaysMonth: args.workDaysMonth,
          scheduledStart: args.scheduledStart,
        });
      }
      await audit(ctx, args.actor, "تعديل أجر", `${args.staffName}: ${args.rate} (${args.rateType})`);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  addPayrollAdjustment: defineAction({
    description: "Adds a payroll bonus, deduction, or advance for a staff member in a month.",
    request: z.object({
      staffName: z.string().trim().min(1).max(60),
      month: z.string().regex(/^\d{4}-\d{2}$/),
      kind: z.enum(["deduction", "advance", "bonus"]),
      amount: z.number().positive().max(10000000),
      note: z.string().trim().max(200).default(""),
      actor: z.string().trim().max(60).default(""),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await db.insert(schema.payrollAdjustments).values({
        staffName: args.staffName,
        month: args.month,
        kind: args.kind,
        amount: args.amount,
        note: args.note,
      });
      await audit(
        ctx,
        args.actor,
        args.kind === "bonus" ? "مكافأة" : args.kind === "advance" ? "سلفة" : "خصم مرتب",
        `${args.staffName}: ${args.amount} جنيه (${args.month})`,
      );
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deletePayrollAdjustment: defineAction({
    description: "Removes one payroll adjustment entry.",
    request: z.object({ id: z.number().int().positive(), actor: z.string().trim().max(60).default("") }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await db.delete(schema.payrollAdjustments).where(eq(schema.payrollAdjustments.id, args.id));
      await audit(ctx, args.actor, "حذف بند مرتب", `#${args.id}`);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  markPayrollPaid: defineAction({
    description: "Marks a staff member's salary for a month as paid (or unmarks it).",
    request: z.object({
      staffName: z.string().trim().min(1).max(60),
      month: z.string().regex(/^\d{4}-\d{2}$/),
      paid: z.boolean(),
      actor: z.string().trim().max(60).default(""),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      if (args.paid) {
        const existing = await db
          .select()
          .from(schema.payrollPayments)
          .where(
            and(eq(schema.payrollPayments.staffName, args.staffName), eq(schema.payrollPayments.month, args.month)),
          );
        if (!existing[0]) {
          await db.insert(schema.payrollPayments).values({ staffName: args.staffName, month: args.month });
        }
      } else {
        await db
          .delete(schema.payrollPayments)
          .where(
            and(eq(schema.payrollPayments.staffName, args.staffName), eq(schema.payrollPayments.month, args.month)),
          );
      }
      await audit(ctx, args.actor, args.paid ? "صرف مرتب" : "إلغاء صرف مرتب", `${args.staffName} (${args.month})`);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  getPerformance: defineAction({
    description:
      "Returns the last 7 days of sales, top-selling items, sales by cashier and by payment method, and today's peak hour for the performance tab.",
    request: z.object({}),
    response: z.object({
      days: z.array(z.object({ date: z.string(), total: z.number(), count: z.number() })),
      topItems: z.array(
        z.object({ nameAr: z.string(), nameEn: z.string(), qty: z.number(), total: z.number() }),
      ),
      byCashier: z.array(z.object({ cashier: z.string(), total: z.number(), count: z.number() })),
      byPayment: z.array(z.object({ method: z.string(), total: z.number(), count: z.number() })),
      weekTotal: z.number(),
      weekOrders: z.number(),
      peakHour: z.string().nullable(),
      hourlyBest: z.array(
        z.object({ hour: z.number(), nameAr: z.string(), qty: z.number(), total: z.number() }),
      ),
      ratingAvg: z.number().nullable(),
      ratingCount: z.number(),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const today = cairoToday();
      const days: { date: string; total: number; count: number }[] = [];
      const allOrders: OrderRow[] = [];
      for (let i = 6; i >= 0; i--) {
        const d = new Date(cairoMidnight(today).getTime() - i * 24 * 60 * 60 * 1000);
        const dateStr = new Intl.DateTimeFormat("en-CA", {
          timeZone: CAIRO,
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }).format(d);
        const { start, end } = dayRange(dateStr);
        const rows = await db
          .select()
          .from(schema.orders)
          .where(
            and(
              eq(schema.orders.status, "completed"),
              eq(schema.orders.paymentStatus, "paid"),
              gte(schema.orders.createdAt, start),
              lt(schema.orders.createdAt, end),
            ),
          );
        allOrders.push(...rows);
        days.push({
          date: dateStr,
          total: round2(rows.reduce((s, o) => s + o.total, 0)),
          count: rows.length,
        });
      }
      const ids = allOrders.map((o) => o.id);
      const itemMap = new Map<string, { nameAr: string; nameEn: string; qty: number; total: number }>();
      if (ids.length > 0) {
        const lines = await db
          .select()
          .from(schema.orderLines)
          .where(inArray(schema.orderLines.orderId, ids));
        for (const l of lines) {
          const key = `${l.nameAr}|${l.nameEn}`;
          const cur = itemMap.get(key) ?? { nameAr: l.nameAr, nameEn: l.nameEn, qty: 0, total: 0 };
          cur.qty += l.qty;
          cur.total = round2(cur.total + l.unitPrice * l.qty);
          itemMap.set(key, cur);
        }
      }
      const cashierMap = new Map<string, { total: number; count: number }>();
      const paymentMap = new Map<string, { total: number; count: number }>();
      const hourMap = new Map<number, number>();
      const hourFmt = new Intl.DateTimeFormat("en-US", {
        timeZone: CAIRO,
        hour: "numeric",
        hourCycle: "h23",
      });
      for (const o of allOrders) {
        const cKey = o.cashier || "—";
        const c = cashierMap.get(cKey) ?? { total: 0, count: 0 };
        c.total = round2(c.total + o.total);
        c.count += 1;
        cashierMap.set(cKey, c);
        const p = paymentMap.get(o.paymentMethod) ?? { total: 0, count: 0 };
        p.total = round2(p.total + o.total);
        p.count += 1;
        paymentMap.set(o.paymentMethod, p);
      }
      const { start, end } = dayRange(today);
      const todayOrders = allOrders.filter((o) => o.createdAt >= start && o.createdAt < end);
      for (const o of todayOrders) {
        const h = Number(hourFmt.format(o.createdAt));
        hourMap.set(h, (hourMap.get(h) ?? 0) + 1);
      }
      let peakHour: string | null = null;
      let peakCount = 0;
      for (const [h, count] of hourMap.entries()) {
        if (count > peakCount) {
          peakCount = count;
          peakHour = `${h}:00`;
        }
      }
      // Best seller per hour today + star ratings this week.
      const rated = allOrders.filter((o) => o.rating != null);
      const hourlyBest: { hour: number; nameAr: string; qty: number; total: number }[] = [];
      if (todayOrders.length > 0) {
        const todayLines = await db
          .select()
          .from(schema.orderLines)
          .where(inArray(schema.orderLines.orderId, todayOrders.map((o) => o.id)));
        const hourOf = new Map(todayOrders.map((o) => [o.id, Number(hourFmt.format(o.createdAt))]));
        const byHourItem = new Map<string, { hour: number; nameAr: string; qty: number; total: number }>();
        for (const l of todayLines) {
          const hour = hourOf.get(l.orderId) ?? 0;
          const key = `${hour}|${l.nameAr}`;
          const cur = byHourItem.get(key) ?? { hour, nameAr: l.nameAr, qty: 0, total: 0 };
          cur.qty += l.qty;
          cur.total = round2(cur.total + l.unitPrice * l.qty);
          byHourItem.set(key, cur);
        }
        const bestByHour = new Map<number, { hour: number; nameAr: string; qty: number; total: number }>();
        for (const v of byHourItem.values()) {
          const cur = bestByHour.get(v.hour);
          if (!cur || v.qty > cur.qty) bestByHour.set(v.hour, v);
        }
        hourlyBest.push(...[...bestByHour.values()].sort((a, b) => a.hour - b.hour));
      }
      return {
        days,
        topItems: [...itemMap.values()].sort((a, b) => b.qty - a.qty).slice(0, 8),
        byCashier: [...cashierMap.entries()]
          .map(([cashier, v]) => ({ cashier, ...v }))
          .sort((a, b) => b.total - a.total),
        byPayment: [...paymentMap.entries()].map(([method, v]) => ({ method, ...v })),
        weekTotal: round2(days.reduce((s, d) => s + d.total, 0)),
        weekOrders: days.reduce((s, d) => s + d.count, 0),
        peakHour,
        hourlyBest,
        ratingAvg: rated.length
          ? round2(rated.reduce((sum, o) => sum + (o.rating ?? 0), 0) / rated.length)
          : null,
        ratingCount: rated.length,
      };
    },
  }),

  getStaffStatus: defineAction({
    description:
      "Returns only how many staff login accounts exist, so the start screen can choose between first-time manager setup and the PIN pad. Never returns names, roles, or PIN codes.",
    request: z.object({}),
    response: z.object({ count: z.number() }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select({ id: schema.staffAccounts.id }).from(schema.staffAccounts);
      return { count: rows.length };
    },
  }),

  listStaff: defineAction({
    description:
      "Lists all staff login accounts including their PIN codes. Manager-only: the caller must pass a PIN code that belongs to an active manager, verified server-side.",
    request: z.object({ managerPin: z.string().max(10).default("") }),
    response: z.object({
      staff: z.array(
        z.object({
          id: z.number(),
          name: z.string(),
          pin: z.string(),
          role: z.string(),
          active: z.boolean(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireManager(ctx, args.managerPin);
      const rows = await db
        .select()
        .from(schema.staffAccounts)
        .orderBy(asc(schema.staffAccounts.id));
      return {
        staff: rows.map((r) => ({
          id: r.id,
          name: r.name,
          pin: r.pin,
          role: r.role,
          active: r.active === 1,
        })),
      };
    },
  }),

  loginWithPin: defineAction({
    description:
      "Signs a staff member in with their personal numeric PIN code and returns their name and role, which decides what they can open.",
    request: z.object({ pin: z.string().regex(/^\d{4}$/, "الرمز ٤ أرقام") }),
    response: z.object({
      id: z.number(),
      name: z.string(),
      role: z.enum(["manager", "cashier"]),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [row] = await db
        .select()
        .from(schema.staffAccounts)
        .where(and(eq(schema.staffAccounts.pin, args.pin), eq(schema.staffAccounts.active, 1)));
      if (!row) throw new Error("الرمز غير صحيح — راجع المدير لو نسيته");
      return { id: row.id, name: row.name, role: row.role };
    },
  }),

  saveStaff: defineAction({
    description:
      "Creates a staff login account or updates one (name, 4-digit PIN code, role, active). Only allowed freely for the very first manager account; afterwards the caller must pass a PIN code belonging to an active manager.",
    request: z.object({
      id: z.number().int().positive().nullable().default(null),
      name: z.string().trim().min(2, "اكتب الاسم").max(40),
      pin: z.string().regex(/^\d{4}$/, "الرمز لازم ٤ أرقام بالظبط"),
      role: z.enum(["manager", "cashier"]),
      active: z.boolean().default(true),
      actor: z.string().max(60).default(""),
      managerPin: z.string().max(10).default(""),
    }),
    response: z.object({ ok: z.literal(true), id: z.number() }),
    async handler(ctx, args): Promise<{ ok: true; id: number }> {
      const db = ctx.db<typeof schema>();
      const all = await db.select().from(schema.staffAccounts);
      const firstSetup = all.length === 0;
      if (firstSetup) {
        if (args.role !== "manager") throw new Error("أول حساب لازم يكون مدير");
      } else {
        await requireManager(ctx, args.managerPin);
      }
      const clash = all.find((r) => r.pin === args.pin && r.id !== args.id);
      if (clash) throw new Error(`الرمز ده مستخدم لـ${clash.name} — اختر رمزًا تاني`);
      if (args.id != null) {
        const existing = all.find((r) => r.id === args.id);
        if (!existing) throw new Error("الحساب غير موجود");
        // Never leave the till without an active manager.
        const managersLeft = all.filter(
          (r) => r.role === "manager" && r.active === 1 && r.id !== args.id,
        ).length;
        if (existing.role === "manager" && (args.role !== "manager" || !args.active) && managersLeft === 0) {
          throw new Error("لازم يفضل مدير واحد شغال على الأقل");
        }
        await db
          .update(schema.staffAccounts)
          .set({ name: args.name, pin: args.pin, role: args.role, active: args.active ? 1 : 0 })
          .where(eq(schema.staffAccounts.id, args.id));
        await audit(ctx, args.actor, "تعديل حساب دخول", `${args.name} (${args.role})`);
        ctx.invalidateQueries();
        return { ok: true, id: args.id };
      }
      const [created] = await db
        .insert(schema.staffAccounts)
        .values({ name: args.name, pin: args.pin, role: args.role, active: args.active ? 1 : 0 })
        .returning({ id: schema.staffAccounts.id });
      await audit(ctx, args.actor || args.name, "حساب دخول جديد", `${args.name} (${args.role})`);
      ctx.invalidateQueries();
      return { ok: true, id: created?.id ?? 0 };
    },
  }),

  deleteStaff: defineAction({
    description: "Deletes a staff login account; the caller must pass a PIN code belonging to an active manager, and the last active manager cannot be deleted.",
    request: z.object({
      id: z.number().int().positive(),
      actor: z.string().max(60).default(""),
      managerPin: z.string().max(10).default(""),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await requireManager(ctx, args.managerPin);
      const all = await db.select().from(schema.staffAccounts);
      const target = all.find((r) => r.id === args.id);
      if (!target) throw new Error("الحساب غير موجود");
      const managersLeft = all.filter(
        (r) => r.role === "manager" && r.active === 1 && r.id !== args.id,
      ).length;
      if (target.role === "manager" && target.active === 1 && managersLeft === 0) {
        throw new Error("لازم يفضل مدير واحد شغال على الأقل");
      }
      await db.delete(schema.staffAccounts).where(eq(schema.staffAccounts.id, args.id));
      await audit(ctx, args.actor, "حذف حساب دخول", target.name);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  openDrawer: defineAction({
    description:
      "Records a cash-drawer opening (F12 / drawer button) in the audit log. The physical kick happens on the till device (printer/serial drawer); this only logs who opened it and why.",
    request: z.object({
      actor: z.string().trim().max(60).default(""),
      reason: z.string().trim().max(120).default(""),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      await audit(ctx, args.actor, "فتح الدرج", args.reason);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  holdInvoice: defineAction({
    description:
      "Parks the current invoice on a table (F9): stores the full cart snapshot so it can be restored and completed later. One held invoice per table label.",
    request: z.object({
      tableLabel: z.string().trim().min(1).max(40),
      cartJson: z.string().min(2).max(30000),
      total: z.number().min(0).max(1000000),
      cashier: z.string().trim().max(60).default(""),
    }),
    response: z.object({ id: z.number(), tableLabel: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      try {
        JSON.parse(args.cartJson);
      } catch {
        throw new Error("الفاتورة غير صالحة للتعليق");
      }
      const existing = await db
        .select()
        .from(schema.heldInvoices)
        .where(eq(schema.heldInvoices.tableLabel, args.tableLabel));
      if (existing[0]) {
        throw new Error(`ترابيزة ${args.tableLabel} عليها فاتورة معلقة أصلًا — كمّلها الأول أو اختار ترابيزة تانية`);
      }
      const [row] = await db
        .insert(schema.heldInvoices)
        .values({
          tableLabel: args.tableLabel,
          cartJson: args.cartJson,
          total: round2(args.total),
          cashier: args.cashier,
        })
        .returning({ id: schema.heldInvoices.id });
      if (!row) throw new Error("تعذّر تعليق الفاتورة");
      await audit(ctx, args.cashier, "تعليق فاتورة", `ترابيزة ${args.tableLabel} · ${round2(args.total)} جنيه`);
      ctx.invalidateQueries();
      return { id: row.id, tableLabel: args.tableLabel };
    },
  }),

  listHeldInvoices: defineAction({
    description: "Lists invoices parked on tables (F9), oldest first, with their cart snapshots.",
    request: z.object({}),
    response: z.object({
      held: z.array(
        z.object({
          id: z.number(),
          tableLabel: z.string(),
          cartJson: z.string(),
          total: z.number(),
          cashier: z.string(),
          createdAt: z.string(),
        }),
      ),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.heldInvoices)
        .orderBy(asc(schema.heldInvoices.id));
      return {
        held: rows.map((r) => ({
          id: r.id,
          tableLabel: r.tableLabel,
          cartJson: r.cartJson,
          total: r.total,
          cashier: r.cashier,
          createdAt: r.createdAt.toISOString(),
        })),
      };
    },
  }),

  resumeHeldInvoice: defineAction({
    description:
      "Restores a parked table invoice into the till and removes it from the held list, so it can be edited and paid.",
    request: z.object({
      id: z.number().int().positive(),
      actor: z.string().trim().max(60).default(""),
    }),
    response: z.object({
      tableLabel: z.string(),
      cartJson: z.string(),
      total: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [row] = await db
        .delete(schema.heldInvoices)
        .where(eq(schema.heldInvoices.id, args.id))
        .returning();
      if (!row) throw new Error("الفاتورة المعلقة غير موجودة — يمكن حد كمّلها");
      await audit(ctx, args.actor, "استرجاع فاتورة معلقة", `ترابيزة ${row.tableLabel} · ${row.total} جنيه`);
      ctx.invalidateQueries();
      return { tableLabel: row.tableLabel, cartJson: row.cartJson, total: row.total };
    },
  }),

  deleteHeldInvoice: defineAction({
    description: "Cancels a parked table invoice without selling it.",
    request: z.object({
      id: z.number().int().positive(),
      actor: z.string().trim().max(60).default(""),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const [row] = await db
        .delete(schema.heldInvoices)
        .where(eq(schema.heldInvoices.id, args.id))
        .returning();
      if (!row) throw new Error("الفاتورة المعلقة غير موجودة");
      await audit(ctx, args.actor, "إلغاء فاتورة معلقة", `ترابيزة ${row.tableLabel} · ${row.total} جنيه`);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  listCreditCustomers: defineAction({
    description:
      "Lists regulars who pay later (آجل) with each one's outstanding balance (charges minus payments) and recent transactions.",
    request: z.object({}),
    response: z.object({
      customers: z.array(
        z.object({
          id: z.number(),
          name: z.string(),
          phone: z.string(),
          note: z.string(),
          balance: z.number(),
          totalCharged: z.number(),
          totalPaid: z.number(),
          history: z.array(
            z.object({
              id: z.number(),
              kind: z.string(),
              amount: z.number(),
              method: z.string(),
              note: z.string(),
              actor: z.string(),
              createdAt: z.string(),
            }),
          ),
        }),
      ),
      totalDue: z.number(),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const custs = await db
        .select()
        .from(schema.creditCustomers)
        .where(eq(schema.creditCustomers.active, 1))
        .orderBy(asc(schema.creditCustomers.name));
      const txs = await db
        .select()
        .from(schema.creditTransactions)
        .orderBy(desc(schema.creditTransactions.id));
      const customers = custs.map((c) => {
        const mine = txs.filter((t) => t.customerId === c.id);
        const totalCharged = round2(mine.filter((t) => t.kind === "charge").reduce((s, t) => s + t.amount, 0));
        const totalPaid = round2(mine.filter((t) => t.kind === "payment").reduce((s, t) => s + t.amount, 0));
        return {
          id: c.id,
          name: c.name,
          phone: c.phone,
          note: c.note,
          balance: round2(totalCharged - totalPaid),
          totalCharged,
          totalPaid,
          history: mine.slice(0, 20).map((t) => ({
            id: t.id,
            kind: t.kind,
            amount: t.amount,
            method: t.method,
            note: t.note,
            actor: t.actor,
            createdAt: t.createdAt.toISOString(),
          })),
        };
      });
      customers.sort((a, b) => b.balance - a.balance);
      return {
        customers,
        totalDue: round2(customers.reduce((s, c) => s + Math.max(0, c.balance), 0)),
      };
    },
  }),

  addCreditCustomer: defineAction({
    description: "Adds a regular customer who pays later (آجل), with an optional opening balance owed.",
    request: z.object({
      name: z.string().trim().min(1).max(80),
      phone: z.string().trim().max(20).default(""),
      note: z.string().trim().max(200).default(""),
      openingBalance: z.number().min(0).max(1000000).default(0),
      actor: z.string().trim().max(60).default(""),
    }),
    response: z.object({ id: z.number(), name: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const dup = await db
        .select()
        .from(schema.creditCustomers)
        .where(and(eq(schema.creditCustomers.name, args.name), eq(schema.creditCustomers.active, 1)));
      if (dup[0]) throw new Error(`«${args.name}» موجود أصلًا في عملاء الآجل`);
      const [row] = await db
        .insert(schema.creditCustomers)
        .values({ name: args.name, phone: args.phone.replace(/[^0-9+]/g, ""), note: args.note })
        .returning({ id: schema.creditCustomers.id });
      if (!row) throw new Error("تعذّر إضافة العميل");
      if (args.openingBalance > 0) {
        await db.insert(schema.creditTransactions).values({
          customerId: row.id,
          kind: "charge",
          amount: round2(args.openingBalance),
          method: "credit",
          note: "رصيد سابق",
          actor: args.actor,
        });
      }
      await audit(ctx, args.actor, "عميل آجل جديد", args.name);
      ctx.invalidateQueries();
      return { id: row.id, name: args.name };
    },
  }),

  recordCreditPayment: defineAction({
    description:
      "Records a repayment from a credit regular. Cash repayments during an open shift enter the drawer expectation as cash-in.",
    request: z.object({
      customerId: z.number().int().positive(),
      amount: z.number().positive().max(1000000),
      method: z.enum(["cash", "card", "instapay"]).default("cash"),
      note: z.string().trim().max(200).default(""),
      actor: z.string().trim().max(60).default(""),
    }),
    response: z.object({ balance: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [cust] = await db
        .select()
        .from(schema.creditCustomers)
        .where(and(eq(schema.creditCustomers.id, args.customerId), eq(schema.creditCustomers.active, 1)));
      if (!cust) throw new Error("عميل الآجل غير موجود");
      const txs = await db
        .select()
        .from(schema.creditTransactions)
        .where(eq(schema.creditTransactions.customerId, cust.id));
      const balance = round2(
        txs.reduce((s, t) => s + (t.kind === "charge" ? t.amount : -t.amount), 0),
      );
      const amount = round2(args.amount);
      if (amount > balance) {
        throw new Error(`المبلغ أكبر من اللي عليه — المستحق ${balance} جنيه بس`);
      }
      await db.insert(schema.creditTransactions).values({
        customerId: cust.id,
        kind: "payment",
        amount,
        method: args.method,
        note: args.note || "سداد آجل",
        actor: args.actor,
      });
      if (args.method === "cash") {
        const shift = await openShiftRow(ctx);
        if (shift) {
          await db.insert(schema.cashMovements).values({
            shiftId: shift.id,
            kind: "cash_in",
            amount,
            note: `سداد آجل · ${cust.name}`,
          });
        }
      }
      await audit(ctx, args.actor, "سداد آجل", `${cust.name} · ${amount} جنيه (${args.method})`);
      ctx.invalidateQueries();
      return { balance: round2(balance - amount) };
    },
  }),

  recordCreditCharge: defineAction({
    description: "Adds a manual amount owed by a credit regular (an invoice taken outside the till).",
    request: z.object({
      customerId: z.number().int().positive(),
      amount: z.number().positive().max(1000000),
      note: z.string().trim().max(200).default(""),
      actor: z.string().trim().max(60).default(""),
    }),
    response: z.object({ balance: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [cust] = await db
        .select()
        .from(schema.creditCustomers)
        .where(and(eq(schema.creditCustomers.id, args.customerId), eq(schema.creditCustomers.active, 1)));
      if (!cust) throw new Error("عميل الآجل غير موجود");
      const amount = round2(args.amount);
      await db.insert(schema.creditTransactions).values({
        customerId: cust.id,
        kind: "charge",
        amount,
        method: "credit",
        note: args.note || "مبلغ آجل",
        actor: args.actor,
      });
      const txs = await db
        .select()
        .from(schema.creditTransactions)
        .where(eq(schema.creditTransactions.customerId, cust.id));
      await audit(ctx, args.actor, "مبلغ آجل", `${cust.name} · ${amount} جنيه`);
      ctx.invalidateQueries();
      return {
        balance: round2(txs.reduce((s, t) => s + (t.kind === "charge" ? t.amount : -t.amount), 0)),
      };
    },
  }),
} satisfies ActionsModule;
