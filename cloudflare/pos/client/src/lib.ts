// Shared labels and formatting for the AL3RRAB cashier (Arabic-first, classic
// bilingual: Arabic label with the English term beside it).

export const CATEGORIES: { key: string; ar: string; en: string }[] = [
  { key: "breakfast", ar: "الفطار", en: "BREAKFAST" },
  { key: "hot-coffee", ar: "القهوة الساخنة", en: "HOT COFFEE" },
  { key: "iced-coffee", ar: "القهوة المثلجة", en: "ICED COFFEE" },
  { key: "hot-matcha", ar: "ماتشا ساخنة", en: "HOT MATCHA" },
  { key: "iced-matcha", ar: "ماتشا مثلجة", en: "ICED MATCHA" },
  { key: "hot-drinks", ar: "مشروبات ساخنة", en: "HOT DRINKS" },
  { key: "iced-drinks", ar: "مشروبات مثلجة", en: "ICED DRINKS" },
  { key: "mojito", ar: "موهيتو", en: "MOJITO" },
  { key: "dessert", ar: "حلويات", en: "DESSERT" },
  { key: "soft", ar: "مشروبات غازية", en: "SOFT DRINKS" },
];

export function categoryOf(key: string): { ar: string; en: string } {
  const found = CATEGORIES.find((c) => c.key === key);
  return found ? { ar: found.ar, en: found.en } : { ar: key, en: key.toUpperCase() };
}

/** Big colored tiles per category, like the cafe's own till screen.
 *  `fg` is the readable text color on that tile. */
export const CATEGORY_TILES: Record<string, { bg: string; fg: string }> = {
  breakfast: { bg: "#e8873a", fg: "#ffffff" },
  "hot-coffee": { bg: "#d9534f", fg: "#ffffff" },
  "iced-coffee": { bg: "#cbb693", fg: "#3d2f16" },
  "hot-matcha": { bg: "#7fae4c", fg: "#ffffff" },
  "iced-matcha": { bg: "#a4c639", fg: "#ffffff" },
  "hot-drinks": { bg: "#e2703a", fg: "#ffffff" },
  "iced-drinks": { bg: "#5b84c4", fg: "#ffffff" },
  mojito: { bg: "#3fae6a", fg: "#ffffff" },
  dessert: { bg: "#c94f6d", fg: "#ffffff" },
  soft: { bg: "#7d6ba8", fg: "#ffffff" },
};

export function categoryTile(key: string): { bg: string; fg: string } {
  return CATEGORY_TILES[key] ?? { bg: "#5d6f63", fg: "#ffffff" };
}

export type StaffRole = "manager" | "cashier" | "barista";

export const ROLE_LABELS: Record<StaffRole, string> = {
  manager: "مدير",
  cashier: "كاشير",
  barista: "باريستا",
};

export const PAYMENT_LABELS: Record<string, string> = {
  cash: "نقدي",
  card: "بطاقة",
  instapay: "إنستاباي",
};

export const ORDER_TYPE_LABELS: Record<string, string> = {
  dine_in: "محلي",
  takeaway: "تيك أواي",
  delivery: "توصيل",
};

export const MOVE_KIND_LABELS: Record<string, string> = {
  purchase: "شراء",
  consumption: "استهلاك مبيعات",
  waste: "هالك",
  correction: "تسوية جرد",
  return: "مرتجع إلغاء طلب",
};

/** Invoice number as shown on receipts and reports, e.g. INV-0042 */
export function invNo(id: number): string {
  return `INV-${String(id).padStart(4, "0")}`;
}

/** Money with Latin tabular digits, e.g. 1,250.50 */
export function fmt(n: number): string {
  return n.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

export function fmtQty(n: number): string {
  return n.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 3 });
}

export function egp(n: number): string {
  return `${fmt(n)} جنيه`;
}

export function timeLabel(iso: string): string {
  return new Date(iso).toLocaleTimeString("ar-EG", {
    timeZone: "Africa/Cairo",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function dateTimeLabel(iso: string): string {
  const d = new Date(iso);
  const date = d.toLocaleDateString("ar-EG", {
    timeZone: "Africa/Cairo",
    day: "numeric",
    month: "long",
  });
  return `${date} · ${timeLabel(iso)}`;
}

/** Today's date in Cairo as YYYY-MM-DD (for the reports date input). */
export function cairoToday(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export function varianceLabel(variance: number): { text: string; tone: "bad" | "good" | "flat" } {
  if (variance < 0) return { text: `عجز ${egp(Math.abs(variance))}`, tone: "bad" };
  if (variance > 0) return { text: `زيادة ${egp(variance)}`, tone: "good" };
  return { text: "الدرج مطابق تمامًا", tone: "flat" };
}
