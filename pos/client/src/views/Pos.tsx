import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Minus, Plus, Printer } from "lucide-react";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../../server/src/actions";
import { api } from "../api";
import { egp, fmt, fmtQty } from "../lib";
import {
  Card,
  Field,
  Modal,
  More,
  Notice,
  Receipt,
  btnGhost,
  btnGold,
  inputCls,
  type ReceiptData,
} from "../components";
import { ItemGrid, chipCls, type CartLine, type MenuItem } from "./ItemGrid";
import { PickupDisplay, Queue, useQueue } from "./Queue";
import { ManagerPinModal, getDiscountThreshold } from "../security";

const FIELDS = actionFields<typeof Actions>();

export type PosMode = "till" | "queue" | "display";

export function Pos({
  cashier,
  mode,
  setMode,
  allowedModes,
}: {
  cashier: string;
  mode: PosMode;
  setMode: (m: PosMode) => void;
  /** When set (e.g. barista), only these screens show — no till. */
  allowedModes?: PosMode[];
}) {
  const queryClient = useQueryClient();
  const queue = useQueue();
  const newCount = (queue.data?.orders ?? []).filter((o) => o.prepStatus === "new").length;
  const queueCount = queue.data?.orders.length ?? 0;
  const [cart, setCart] = useState<Map<number, CartLine>>(new Map());
  const [orderType, setOrderType] = useState<"dine_in" | "takeaway" | "delivery">("takeaway");
  const [discount, setDiscount] = useState("");
  const [discountPct, setDiscountPct] = useState(0);
  const [note, setNote] = useState("");
  const [phone, setPhone] = useState("");
  const [optIn, setOptIn] = useState(false);
  const [pinGate, setPinGate] = useState(false);
  const [payment, setPayment] = useState<"cash" | "card" | "instapay">("cash");
  const [paid, setPaid] = useState("");
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState<ReceiptData | null>(null);
  const [shortages, setShortages] = useState<{ name: string; unit: string; qty: number }[]>([]);
  // Customer ordering is not a separate screen: the customer picks from the
  // same menu right here, and the order lands in «الطلبات» for the staff.
  const [customerMode, setCustomerMode] = useState(false);
  const [customerName, setCustomerName] = useState("");
  const [customerDone, setCustomerDone] = useState<{ number: number; total: number } | null>(null);


  const lines = [...cart.values()];
  const subtotal = lines.reduce((s, l) => s + l.item.price * l.qty, 0);
  const discountVal =
    discountPct > 0
      ? Math.round(((subtotal * discountPct) / 100) * 100) / 100
      : Math.min(Math.max(0, Number(discount) || 0), subtotal);
  const effectivePct = subtotal > 0 ? Math.round((discountVal / subtotal) * 1000) / 10 : 0;
  const total = subtotal - discountVal;
  const paidVal = paid === "" ? null : Number(paid);
  const change = payment === "cash" && paidVal != null ? Math.max(0, paidVal - total) : null;
  const cartCount = lines.reduce((s, l) => s + l.qty, 0);

  const add = (item: MenuItem) =>
    setCart((prev) => {
      const next = new Map(prev);
      next.set(item.id, { item, qty: (next.get(item.id)?.qty ?? 0) + 1 });
      return next;
    });
  const setQty = (id: number, qty: number) =>
    setCart((prev) => {
      const next = new Map(prev);
      const cur = next.get(id);
      if (!cur) return prev;
      if (qty <= 0) next.delete(id);
      else next.set(id, { ...cur, qty });
      return next;
    });
  const clearCart = () => {
    setCart(new Map());
    setDiscount("");
    setDiscountPct(0);
    setNote("");
    setPhone("");
    setOptIn(false);
    setPaid("");
    setError("");
  };

  const create = useMutation({
    mutationFn: async () =>
      await api.createOrder({
        lines: lines.map((l) => ({ menuItemId: l.item.id, qty: l.qty })),
        orderType,
        discount: discountVal,
        paymentMethod: payment,
        paidAmount: payment === "cash" ? paidVal : null,
        cashier,
        source: "cashier",
        customerName: "",
        note: note.trim(),
        discountPct: effectivePct,
        customerPhone: phone.trim(),
        optInOffers: optIn,
      }),
    onSuccess: (res) => {
      setReceipt({
        orderId: res.order.id,
        number: res.order.number,
        createdAt: new Date().toISOString(),
        cashier,
        orderType,
        lines: lines.map((l) => ({ nameAr: l.item.nameAr, nameEn: l.item.nameEn, unitPrice: l.item.price, qty: l.qty })),
        subtotal,
        discount: discountVal,
        total: res.order.total,
        paymentMethod: payment,
        paidAmount: payment === "cash" ? paidVal : null,
        changeDue: res.order.changeDue,
      });
      setShortages(res.shortages);
      clearCart();
      queryClient.invalidateQueries();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "تعذّر إتمام البيع"),
  });

  // A customer order from this same screen: unpaid, goes straight to the
  // queue («الطلبات») and the alerts bell as a new order.
  const createSelf = useMutation({
    mutationFn: async () =>
      await api.createOrder({
        lines: lines.map((l) => ({ menuItemId: l.item.id, qty: l.qty })),
        orderType: "takeaway",
        discount: 0,
        paymentMethod: payment,
        paidAmount: null,
        cashier: "",
        source: "self",
        customerName: customerName.trim(),
        note: note.trim(),
        discountPct: 0,
        customerPhone: phone.trim(),
        optInOffers: optIn,
      }),
    onSuccess: (res) => {
      setCustomerDone({ number: res.order.number, total: res.order.total });
      setShortages(res.shortages);
      clearCart();
      setCustomerName("");
      queryClient.invalidateQueries();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "تعذّر إرسال الطلب"),
  });

  const chip = chipCls;

  const allModes: { key: PosMode; label: string; badge?: number }[] = [
    { key: "till", label: "بيع" },
    { key: "queue", label: "الطلبات", badge: newCount },
    { key: "display", label: "شاشة الاستلام", badge: queueCount },
  ];
  const modes = allModes.filter((m) => !allowedModes || allowedModes.includes(m.key));
  const modeBar = (
    <div className="nice-scroll mb-4 flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="وضع شاشة البيع">
      {modes.map((m) => (
        <button
          key={m.key}
          type="button"
          role="tab"
          aria-selected={mode === m.key}
          onClick={() => setMode(m.key)}
          className={`${chip(mode === m.key)} relative shrink-0`}
        >
          {m.label}
          {m.badge != null && m.badge > 0 && (
            <span className="num mr-2 inline-flex h-7 min-w-7 items-center justify-center rounded-full bg-[var(--danger)] px-1 text-base font-bold text-white">
              {m.badge}
            </span>
          )}
        </button>
      ))}
    </div>
  );

  if (mode === "queue") return (<div>{modeBar}<Queue actor={cashier} /></div>);
  if (mode === "display") return (<div>{modeBar}<PickupDisplay /></div>);

  return (
    <div>
      {modeBar}
    <div className="lg:grid lg:grid-cols-[1fr_380px] lg:items-start lg:gap-4">
      <ItemGrid cart={cart} onAdd={add} staff={!customerMode} actor={cashier} />

      {/* الفاتورة */}
      <Card className="mt-4 lg:sticky lg:top-36 lg:mt-0">
        <div id="invoice-panel">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h2 className="font-display text-2xl font-bold">{customerMode ? "طلب عميل" : "الفاتورة"}</h2>
            <button
              type="button"
              aria-pressed={customerMode}
              onClick={() => {
                setCustomerMode(!customerMode);
                setError("");
              }}
              className={chip(customerMode)}
            >
              {customerMode ? "رجوع للبيع" : "طلب عميل"}
            </button>
          </div>
          {customerMode && (
            <p className="mb-2 text-base text-[var(--dim)]">العميل يختار من المنيو، والطلب بيظهر للكاشير في «الطلبات» على طول.</p>
          )}
          {lines.length === 0 ? (
            <p className="py-3 text-lg text-[var(--dim)]">دوس على أي صنف عشان تضيفه.</p>
          ) : (
            <ul className="divide-y divide-[var(--border)]">
              {lines.map(({ item, qty }) => (
                <li key={item.id} className="flex items-center gap-2 py-2.5">
                  <p className="min-w-0 flex-1 truncate text-lg font-medium">{item.nameAr}</p>
                  <div className="flex items-center gap-1.5">
                    <button type="button" aria-label={`إنقاص ${item.nameAr}`} onClick={() => setQty(item.id, qty - 1)} className="flex h-11 w-11 items-center justify-center rounded-full border border-[var(--border)]">
                      <Minus size={18} />
                    </button>
                    <span className="num w-7 text-center text-lg font-bold">{qty}</span>
                    <button type="button" aria-label={`زيادة ${item.nameAr}`} onClick={() => setQty(item.id, qty + 1)} className="flex h-11 w-11 items-center justify-center rounded-full border border-[var(--border)]">
                      <Plus size={18} />
                    </button>
                  </div>
                  <span className="num w-16 text-left text-lg font-bold">{fmt(item.price * qty)}</span>
                </li>
              ))}
            </ul>
          )}

          <div className="mt-3 space-y-3 border-t border-[var(--border)] pt-3">
            <div className="grid grid-cols-3 gap-2" role="group" aria-label="طريقة الدفع">
              {([["cash", "نقدي"], ["card", "بطاقة"], ["instapay", "إنستاباي"]] as const).map(([v, label]) => (
                <button key={v} type="button" aria-pressed={payment === v} onClick={() => setPayment(v)} className={chip(payment === v)}>
                  {label}
                </button>
              ))}
            </div>
            {payment === "cash" && !customerMode && lines.length > 0 && (
              <Field label="العميل دفع كام؟ (جنيه)">
                <input {...FIELDS.createOrder.paidAmount} className={inputCls} inputMode="decimal" placeholder="0" value={paid} onChange={(e) => setPaid(e.target.value)} />
              </Field>
            )}
            <div className="flex items-baseline justify-between">
              <span className="font-display text-xl font-bold">الإجمالي</span>
              <span className="num font-display text-4xl font-bold text-[var(--accent)]">{egp(total)}</span>
            </div>
            {discountVal > 0 && !customerMode && (
              <p className="flex justify-between text-lg font-bold text-[var(--good)]">
                <span>الخصم{effectivePct > 0 ? ` (${effectivePct}%)` : ""}</span>
                <span className="num">− {egp(discountVal)}</span>
              </p>
            )}
            {!customerMode && change != null && change > 0 && (
              <p className="flex justify-between text-xl font-bold text-[var(--good)]">
                <span>الباقي للعميل</span>
                <span className="num">{egp(change)}</span>
              </p>
            )}
            {customerMode && (
              <div className="space-y-3">
                <Field label="اسمك (اختياري)">
                  <input {...FIELDS.createOrder.customerName} className={inputCls} placeholder="مثال: أحمد" value={customerName} onChange={(e) => setCustomerName(e.target.value)} />
                </Field>
                <div>
                  <span className="mb-1 block text-base text-[var(--dim)]">ملحوظة؟</span>
                  <div className="flex flex-wrap gap-2">
                    {["سكر زيادة", "من غير سكر", "من غير لبن", "لبن أقل", "ثلج أقل"].map((n) => (
                      <button key={n} type="button" aria-pressed={note === n} onClick={() => setNote(note === n ? "" : n)} className={chip(note === n)}>
                        {n}
                      </button>
                    ))}
                  </div>
                  <input {...FIELDS.createOrder.note} aria-label="ملحوظة الطلب" className={`${inputCls} mt-2`} placeholder="أو اكتب ملحوظتك…" value={note} onChange={(e) => setNote(e.target.value)} />
                </div>
                <Field label="موبايلك (اختياري — عشان تجمع نقاط)">
                  <input {...FIELDS.createOrder.customerPhone} className={inputCls} inputMode="tel" placeholder="01xxxxxxxxx" value={phone} onChange={(e) => setPhone(e.target.value)} />
                </Field>
                <label className="flex min-h-12 items-center gap-3 text-lg">
                  <input type="checkbox" className="h-6 w-6" checked={optIn} onChange={(e) => setOptIn(e.target.checked)} />
                  موافق أستلم عروض على واتساب
                </label>
                <p className="text-base text-[var(--dim)]">الدفع عند الكاونتر وقت الاستلام.</p>
              </div>
            )}
            {error && <Notice text={error} tone="error" />}
            {customerMode ? (
              <button
                type="button"
                className={`${btnGold} min-h-16 w-full text-2xl`}
                disabled={lines.length === 0 || createSelf.isPending}
                onClick={() => {
                  setError("");
                  createSelf.mutate();
                }}
              >
                {createSelf.isPending ? "جارٍ الإرسال…" : `اطلب · ${egp(total)}`}
              </button>
            ) : (
              <button
                type="button"
                className={`${btnGold} min-h-16 w-full text-2xl`}
                disabled={lines.length === 0 || create.isPending}
                onClick={() => {
                  setError("");
                  if (effectivePct > getDiscountThreshold()) setPinGate(true);
                  else create.mutate();
                }}
              >
                {create.isPending ? "جارٍ الحفظ…" : `بيع · ${egp(total)}`}
              </button>
            )}

            {!customerMode && (
            <More>
              <div>
                <span className="mb-1 block text-base text-[var(--dim)]">نوع الطلب</span>
                <div className="grid grid-cols-3 gap-2" role="group" aria-label="نوع الطلب">
                  {([["takeaway", "تيك أواي"], ["dine_in", "محلي"], ["delivery", "توصيل"]] as const).map(([v, label]) => (
                    <button key={v} type="button" aria-pressed={orderType === v} onClick={() => setOrderType(v)} className={chip(orderType === v)}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <span className="mb-1 block text-base text-[var(--dim)]">خصم بالنسبة</span>
                <div className="grid grid-cols-5 gap-2" role="group" aria-label="خصم بالنسبة">
                  {[0, 5, 10, 15, 20].map((pct) => (
                    <button key={pct} type="button" aria-pressed={discountPct === pct} onClick={() => { setDiscountPct(pct); setDiscount(""); }} className={chip(discountPct === pct)}>
                      {pct === 0 ? "لا" : `${pct}%`}
                    </button>
                  ))}
                </div>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <Field label="نسبة مخصصة %">
                    <input className={inputCls} inputMode="decimal" placeholder="مثال: 25" value={discountPct > 0 && ![5, 10, 15, 20].includes(discountPct) ? String(discountPct) : ""} onChange={(e) => { setDiscountPct(Math.min(100, Math.max(0, Number(e.target.value) || 0))); setDiscount(""); }} />
                  </Field>
                  <Field label="أو خصم (جنيه)">
                    <input {...FIELDS.createOrder.discount} className={inputCls} inputMode="decimal" placeholder="0" value={discount} onChange={(e) => { setDiscount(e.target.value); setDiscountPct(0); }} />
                  </Field>
                </div>
                {effectivePct > getDiscountThreshold() && (
                  <p className="mt-1 text-base font-bold text-[var(--danger)]">خصم كبير ({effectivePct}%) — هيحتاج PIN المدير وهيتسجل.</p>
                )}
              </div>
              <Field label="ملحوظة الطلب (سكر زيادة، من غير لبن…)">
                <input {...FIELDS.createOrder.note} className={inputCls} placeholder="اكتب الملحوظة" value={note} onChange={(e) => setNote(e.target.value)} />
              </Field>
              <Field label="موبايل العميل (اختياري — للنقاط)">
                <input {...FIELDS.createOrder.customerPhone} className={inputCls} inputMode="tel" placeholder="01xxxxxxxxx" value={phone} onChange={(e) => setPhone(e.target.value)} />
              </Field>
              <label className="flex min-h-12 items-center gap-3 text-lg">
                <input type="checkbox" className="h-6 w-6" checked={optIn} onChange={(e) => setOptIn(e.target.checked)} />
                العميل موافق يستلم عروض واتساب
              </label>
              <button type="button" className={`${btnGhost} w-full text-[var(--danger)]`} disabled={lines.length === 0} onClick={clearCart}>
                مسح الفاتورة
              </button>
            </More>
            )}
          </div>
        </div>
      </Card>

      {/* شريط سفلي للموبايل */}
      {lines.length > 0 && (
        <div className="fixed inset-x-0 bottom-[4.5rem] z-30 border-t border-[var(--border)] bg-[var(--surface)] px-4 py-2 lg:hidden">
          <div className="flex items-center justify-between gap-3">
            <span className="text-lg">
              <span className="num font-bold">{cartCount}</span> صنف ·{" "}
              <span className="num font-display text-2xl font-bold text-[var(--accent)]">{egp(total)}</span>
            </span>
            <a href="#invoice-panel" className={`${btnGold} px-6`}>
              الفاتورة
            </a>
          </div>
        </div>
      )}

      {pinGate && (
        <ManagerPinModal
          title="خصم كبير"
          onClose={() => setPinGate(false)}
          onOk={() => { setPinGate(false); create.mutate(); }}
        />
      )}
      {receipt && (
        <Modal label="تم البيع ✓" onClose={() => setReceipt(null)}>
          <Receipt data={receipt} />
          {shortages.length > 0 && (
            <div className="mt-3">
              <Notice tone="error" text={`تنبيه خامات: ${shortages.map((s) => `${s.name} بقى ${fmtQty(s.qty)} ${s.unit}`).join("، ")}`} />
            </div>
          )}
          <div className="mt-4 flex gap-2">
            <button type="button" className={`${btnGold} flex-1`} onClick={() => setReceipt(null)}>
              طلب جديد
            </button>
            <button type="button" className={btnGhost} onClick={() => window.print()}>
              <Printer size={18} /> طباعة
            </button>
          </div>
        </Modal>
      )}
      {customerDone && (
        <Modal label="طلبك اتسجّل ✓" onClose={() => setCustomerDone(null)}>
          <div className="py-4 text-center">
            <p className="text-xl text-[var(--dim)]">رقم الاستلام</p>
            <p className="num font-display my-2 text-8xl font-bold text-[var(--accent)]">{customerDone.number}</p>
            <p className="text-lg">
              الإجمالي <span className="num font-bold">{egp(customerDone.total)}</span> — الدفع عند الكاونتر
            </p>
            <p className="mt-1 text-lg text-[var(--dim)]">الطلب ظهر للكاشير في «الطلبات» وبيتحضّر دلوقتي. استنى رقمك يظهر في «جاهز للاستلام».</p>
          </div>
          {shortages.length > 0 && (
            <div className="mt-3">
              <Notice tone="error" text={`تنبيه خامات: ${shortages.map((s) => `${s.name} بقى ${fmtQty(s.qty)} ${s.unit}`).join("، ")}`} />
            </div>
          )}
          <button type="button" className={`${btnGold} mt-4 min-h-16 w-full text-2xl`} onClick={() => setCustomerDone(null)}>
            طلب جديد
          </button>
        </Modal>
      )}
    </div>
    </div>
  );
}
