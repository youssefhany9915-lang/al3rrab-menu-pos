import { useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";

// Big, easy touch targets everywhere — this till is used standing up.
export const inputCls =
  "w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg-deep)] px-4 py-3 text-lg text-[var(--text)] placeholder:text-[var(--dim)] focus:border-[var(--accent)] focus:outline-none";

export const btnGold =
  "inline-flex min-h-14 items-center justify-center gap-2 rounded-[var(--radius)] bg-[var(--accent)] px-5 py-3 text-lg font-bold text-[var(--on-accent)] transition-opacity disabled:opacity-50";

export const btnGhost =
  "inline-flex min-h-12 items-center justify-center gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-base text-[var(--text)] transition-colors hover:border-[var(--accent)] disabled:opacity-50";

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <section
      className={`rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 ${className}`}
    >
      {children}
    </section>
  );
}

/** Plain Arabic heading only — no English subtitle clutter. */
export function SectionTitle({ ar }: { ar: string; en?: string }) {
  return (
    <div className="mb-3 flex items-baseline gap-3">
      <h2 className="font-display text-2xl font-bold text-[var(--text)]">{ar}</h2>
      <span className="h-px flex-1 bg-[var(--border)]" aria-hidden="true" />
    </div>
  );
}

export function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  en?: string;
  value: string;
  tone?: "bad" | "good" | "gold";
}) {
  const color =
    tone === "bad"
      ? "text-[var(--danger)]"
      : tone === "good"
        ? "text-[var(--good)]"
        : "text-[var(--accent)]";
  return (
    <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3 text-center">
      <p className="text-sm text-[var(--dim)]">{label}</p>
      <p className={`num font-display mt-1 text-2xl font-bold ${color}`}>{value}</p>
    </div>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-base text-[var(--dim)]">{label}</span>
      {children}
    </label>
  );
}

export function Notice({ text, tone = "info" }: { text: string; tone?: "info" | "error" | "success" }) {
  const cls =
    tone === "error"
      ? "border-[var(--danger)] text-[var(--danger)]"
      : tone === "success"
        ? "border-[var(--good)] text-[var(--good)]"
        : "border-[var(--border)] text-[var(--dim)]";
  return (
    <p role="status" className={`rounded-[var(--radius)] border bg-[var(--bg-deep)] px-4 py-3 text-base ${cls}`}>
      {text}
    </p>
  );
}

export function StockChip({ status }: { status: "ok" | "low" | "out" }) {
  if (status === "out")
    return (
      <span className="rounded-full border border-[var(--danger)] px-3 py-1 text-sm font-bold text-[var(--danger)]">
        خلصت — عجز
      </span>
    );
  if (status === "low")
    return (
      <span className="rounded-full border border-[var(--accent)] px-3 py-1 text-sm font-bold text-[var(--accent)]">
        قربت تخلص
      </span>
    );
  return (
    <span className="rounded-full border border-[var(--border)] px-3 py-1 text-sm text-[var(--dim)]">
      متوفرة
    </span>
  );
}

/** Advanced options live behind one big «المزيد» button. */
export function More({ label = "المزيد", children }: { label?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex min-h-14 w-full items-center justify-center gap-2 rounded-[var(--radius)] border border-dashed border-[var(--border)] px-4 py-3 text-lg font-bold text-[var(--dim)]"
      >
        {label}
        <ChevronDown size={20} className={open ? "rotate-180 transition-transform" : "transition-transform"} />
      </button>
      {open && <div className="mt-3 space-y-4">{children}</div>}
    </div>
  );
}

export function Modal({
  label,
  onClose,
  children,
}: {
  label: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-2xl border border-[var(--border)] bg-[var(--surface)] p-4 pb-safe sm:rounded-2xl"
      >
        <div className="mb-3 flex items-center justify-between">
          <h3 className="font-display text-xl font-bold">{label}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="flex h-11 w-11 items-center justify-center rounded-full border border-[var(--border)] text-[var(--dim)]"
          >
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export type ReceiptData = {
  orderId: number;
  number: number;
  createdAt: string;
  cashier: string;
  orderType: string;
  lines: { nameAr: string; nameEn: string; unitPrice: number; qty: number }[];
  subtotal: number;
  discount: number;
  total: number;
  paymentMethod: string;
  creditCustomerName?: string;
  paidAmount: number | null;
  changeDue: number | null;
};

export function Receipt({ data }: { data: ReceiptData }) {
  return (
    <div id="receipt-print" className="bg-white p-5 text-black" dir="rtl">
      <div className="text-center">
        <p className="font-display text-2xl font-bold">العرّاب</p>
        <p className="font-latin text-xs tracking-[0.3em]">AL3RRAB · SPECIALTY COFFEE</p>
        <p className="mt-1 text-xs">٩ عبد الرحمن حسني، الهرم · @al3rrab.eg</p>
      </div>
      <div className="my-3 border-y border-dashed border-neutral-400 py-2 text-sm">
        <p>
          فاتورة <span className="num font-bold">{`INV-${String(data.orderId).padStart(4, "0")}`}</span>
          {" · "}
          {new Date(data.createdAt).toLocaleString("ar-EG", { timeZone: "Africa/Cairo" })}
        </p>
        <p>
          الكاشير: {data.cashier || "—"} · النوع:{" "}
          {data.orderType === "dine_in" ? "محلي" : data.orderType === "delivery" ? "توصيل" : "تيك أواي"}
        </p>
      </div>
      <table className="w-full text-sm">
        <tbody>
          {data.lines.map((l, i) => (
            <tr key={i} className="border-b border-dotted border-neutral-300">
              <td className="py-1">
                {l.nameAr} <span className="num">× {l.qty}</span>
              </td>
              <td className="num py-1 text-left">{(l.unitPrice * l.qty).toLocaleString("en-US")} جنيه</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-3 space-y-1 text-sm">
        <p className="flex justify-between">
          <span>المجموع الفرعي</span>
          <span className="num">{data.subtotal.toLocaleString("en-US")} جنيه</span>
        </p>
        {data.discount > 0 && (
          <p className="flex justify-between">
            <span>الخصم</span>
            <span className="num">− {data.discount.toLocaleString("en-US")} جنيه</span>
          </p>
        )}
        <p className="flex justify-between text-base font-bold">
          <span>الإجمالي</span>
          <span className="num">{data.total.toLocaleString("en-US")} جنيه</span>
        </p>
        <p className="flex justify-between">
          <span>
            الدفع: {data.paymentMethod === "cash" ? "نقدي" : data.paymentMethod === "card" ? "بطاقة" : data.paymentMethod === "credit" ? `آجل${data.creditCustomerName ? ` على ${data.creditCustomerName}` : ""}` : "إنستاباي"}
          </span>
          {data.paidAmount != null && (
            <span className="num">المدفوع {data.paidAmount.toLocaleString("en-US")} جنيه</span>
          )}
        </p>
        {data.changeDue != null && data.changeDue > 0 && (
          <p className="flex justify-between font-bold">
            <span>الباقي</span>
            <span className="num">{data.changeDue.toLocaleString("en-US")} جنيه</span>
          </p>
        )}
      </div>
      <p className="mt-4 text-center text-xs">شكرًا لزيارتكم — العرّاب</p>
    </div>
  );
}

export function Loading() {
  return <p className="py-10 text-center text-lg text-[var(--dim)]">جارٍ التحميل…</p>;
}

export function LoadError({ message }: { message: string }) {
  return (
    <p role="alert" className="py-10 text-center text-lg text-[var(--danger)]">
      تعذّر التحميل: {message}
    </p>
  );
}
