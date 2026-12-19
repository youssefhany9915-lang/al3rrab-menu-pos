import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Minus, Plus, Printer } from "lucide-react";
import { actionFields } from "../shims";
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
import {
  CreditCustomers,
  HeldInvoices,
  useCredit,
  useHeld,
  type HeldInvoice,
  type HeldSnapshot,
} from "./HeldCredit";
import { openCashDrawer } from "../drawer";
import { Customers } from "./Customers";
import { ManagerPinModal, getDiscountThreshold } from "../security";

const FIELDS = actionFields<typeof Actions>();

export type PosMode = "till" | "queue" | "display" | "held" | "credit" | "loyalty";

export function Pos({
  cashier,
  mode,
  setMode,
  allowedModes,
  managerPin = "",
}: {
  cashier: string;
  managerPin?: string;
  mode: PosMode;
  setMode: (m: PosMode) => void;
  /** When set, only these screens show. */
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
  const [payment, setPayment] = useState<"cash" | "card" | "instapay" | "credit">("cash");
  const [creditCustomerId, setCreditCustomerId] = useState<number | null>(null);
  const [holdOpen, setHoldOpen] = useState(false);
  const [tableLabel, setTableLabel] = useState("");
  const [notice, setNotice] = useState("");
  const heldQ = useHeld();
  const creditQ = useCredit();
  const heldCount = heldQ.data?.held.length ?? 0;
  const creditDueCount = (creditQ.data?.customers ?? []).filter((c) => c.balance > 0).length;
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
    setCreditCustomerId(null);
  };

  type SellVars = {
    method: "cash" | "card" | "instapay" | "credit";
    creditId: number | null;
    paidExact: boolean;
  };
  const create = useMutation({
    mutationFn: async (vars: SellVars) =>
      await api.createOrder({
        lines: lines.map((l) => ({ menuItemId: l.item.id, qty: l.qty })),
        orderType,
        discount: discountVal,
        paymentMethod: vars.method,
        creditCustomerId: vars.method === "credit" ? vars.creditId : null,
        paidAmount:
          vars.method === "cash" ? (paidVal ?? (vars.paidExact ? total : null)) : null,
        cashier,
        source: "cashier",
        customerName: "",
        note: note.trim(),
        discountPct: effectivePct,
        customerPhone: phone.trim(),
        optInOffers: optIn,
      }),
    onSuccess: (res, vars) => {
      const creditName =
        vars.method === "credit"
          ? (creditQ.data?.customers ?? []).find((c) => c.id === vars.creditId)?.name
          : undefined;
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
        paymentMethod: vars.method,
        creditCustomerName: creditName,
        paidAmount: vars.method === "cash" ? (paidVal ?? (vars.paidExact ? total : null)) : null,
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
        paymentMethod: payment === "credit" ? "cash" : payment,
        creditCustomerId: null,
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

  const hold = useMutation({
    mutationFn: async (label: string) => {
      const snapshot: HeldSnapshot = {
        lines,
        discount,
        discountPct,
        orderType,
        note,
        phone,
        optIn,
      };
      return await api.holdInvoice({
        tableLabel: label,
        cartJson: JSON.stringify(snapshot),
        total,
        cashier,
      });
    },
    onSuccess: (res) => {
      setHoldOpen(false);
      setTableLabel("");
      clearCart();
      setPayment("cash");
      setNotice(`الفاتورة اتعلقت على ترابيزة ${res.tableLabel} ✓ — هتلاقيها في «المعلقة»`);
      queryClient.invalidateQueries();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "تعذّر تعليق الفاتورة"),
  });

  const resume = useMutation({
    mutationFn: async (h: HeldInvoice) => await api.resumeHeldInvoice({ id: h.id, actor: cashier }),
    onSuccess: (res) => {
      try {
        const snap = JSON.parse(res.cartJson) as HeldSnapshot;
        setCart(new Map(snap.lines.map((l) => [l.item.id, l])));
        setDiscount(snap.discount ?? "");
        setDiscountPct(snap.discountPct ?? 0);
        setOrderType(snap.orderType ?? "dine_in");
        setNote(snap.note ?? "");
        setPhone(snap.phone ?? "");
        setOptIn(!!snap.optIn);
        setPaid("");
        setPayment("cash");
        setCreditCustomerId(null);
        setError("");
        setNotice(`فاتورة ترابيزة ${res.tableLabel} رجعت — كمّلها وادفع بـ F12`);
        setMode("till");
      } catch {
        setError("تعذّر استرجاع الفاتورة المعلقة");
      }
      queryClient.invalidateQueries();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "تعذّر الاسترجاع"),
  });

  const pendingSellRef = useRef<SellVars | null>(null);
  // F12 = open drawer + cash sale of what's on screen.
  // F9  = park the invoice on a table.
  const sellCashF12 = () => {
    if (create.isPending || receipt || pinGate) return;
    setError("");
    setNotice("");
    if (customerMode || lines.length === 0) {
      void openCashDrawer(cashier, "F12 من غير فاتورة");
      setNotice("أمر فتح الدرج اتبعت ✓");
      return;
    }
    void openCashDrawer(cashier, `F12 بيع كاش · ${egp(total)}`);
    setPayment("cash");
    if (effectivePct > getDiscountThreshold()) {
      pendingSellRef.current = { method: "cash", creditId: null, paidExact: true };
      setPinGate(true);
    } else {
      create.mutate({ method: "cash", creditId: null, paidExact: true });
    }
  };
  const f12Ref = useRef(sellCashF12);
  f12Ref.current = sellCashF12;
  const holdStateRef = useRef({ mode, customerMode, lines: lines.length, receipt: !!receipt });
  holdStateRef.current = { mode, customerMode, lines: lines.length, receipt: !!receipt };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "F12") {
        e.preventDefault();
        if (!e.repeat) f12Ref.current();
      } else if (e.key === "F9") {
        e.preventDefault();
        if (e.repeat) return;
        const st = holdStateRef.current;
        if (st.mode === "till" && !st.customerMode && st.lines > 0 && !st.receipt) {
          setError("");
          setHoldOpen(true);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const chip = chipCls;

  const allModes: { key: PosMode; label: string; badge?: number }[] = [
    { key: "till", label: "بيع" },
    { key: "queue", label: "الطلبات", badge: newCount },
    { key: "display", label: "شاشة الاستلام", badge: queueCount },
    { key: "held", label: "المعلقة F9", badge: heldCount },
    { key: "credit", label: "الآجل", badge: creditDueCount },
    { key: "loyalty", label: "اللويالتي" },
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
  if (mode === "held")
    return (
      <div>
        {modeBar}
        {notice && (
          <div className="mx-auto mb-3 max-w-3xl">
            <Notice text={notice} tone="success" />
          </div>
        )}
        <HeldInvoices actor={cashier} cartBusy={lines.length > 0} onResume={(h) => resume.mutate(h)} />
      </div>
    );
  if (mode === "loyalty")
    return (
      <div>
        {modeBar}
        <Customers actor={cashier} managerPin={managerPin} />
      </div>
    );
  if (mode === "credit")
    return (
      <div>
        {modeBar}
        <CreditCustomers actor={cashier} />
      </div>
    );

  return (
    <div>
      {modeBar}
      {notice && (
        <div className="mb-3">
          <Notice text={notice} tone="success" />
        </div>
      )}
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
            <div className={`grid gap-2 ${customerMode ? "grid-cols-3" : "grid-cols-4"}`} role="group" aria-label="طريقة الدفع">
              {(
                customerMode
                  ? ([["cash", "نقدي"], ["card", "بطاقة"], ["instapay", "إنستاباي"]] as const)
                  : ([["cash", "نقدي"], ["card", "بطاقة"], ["instapay", "إنستاباي"], ["credit", "آجل"]] as const)
              ).map(([v, label]) => (
                <button key={v} type="button" aria-pressed={payment === v} onClick={() => setPayment(v)} className={chip(payment === v)}>
                  {label}
                </button>
              ))}
            </div>
            {!customerMode && payment === "credit" && (
              <div>
                <span className="mb-1 block text-base text-[var(--dim)]">آجل على مين؟</span>
                {(creditQ.data?.customers ?? []).length === 0 ? (
                  <button type="button" className={`${btnGhost} w-full`} onClick={() => setMode("credit")}>
                    لسه مفيش عملاء آجل — ضيف عميل من «الآجل»
                  </button>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {(creditQ.data?.customers ?? []).map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        aria-pressed={creditCustomerId === c.id}
                        onClick={() => setCreditCustomerId(c.id)}
                        className={chip(creditCustomerId === c.id)}
                      >
                        {c.name}
                        {c.balance > 0 && <span className="num mr-1 text-base">({egp(c.balance)})</span>}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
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
                disabled={
                  lines.length === 0 ||
                  create.isPending ||
                  (payment === "credit" && creditCustomerId == null)
                }
                onClick={() => {
                  setError("");
                  setNotice("");
                  const vars = {
                    method: payment,
                    creditId: creditCustomerId,
                    paidExact: false,
                  } as const;
                  if (effectivePct > getDiscountThreshold()) {
                    pendingSellRef.current = { ...vars };
                    setPinGate(true);
                  } else create.mutate({ ...vars });
                }}
              >
                {create.isPending
                  ? "جارٍ الحفظ…"
                  : payment === "credit"
                    ? `سجّل آجل · ${egp(total)}`
                    : `بيع · ${egp(total)}`}
              </button>
            )}
            {!customerMode && (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  className={`${btnGhost} min-h-14 text-lg font-bold`}
                  onClick={sellCashF12}
                >
                  افتح الدرج <span className="num">F12</span>
                </button>
                <button
                  type="button"
                  className={`${btnGhost} min-h-14 text-lg font-bold`}
                  disabled={lines.length === 0}
                  onClick={() => {
                    setError("");
                    setHoldOpen(true);
                  }}
                >
                  علّق على ترابيزة <span className="num">F9</span>
                </button>
              </div>
            )}
            {!customerMode && (
              <p className="text-center text-base text-[var(--dim)]">
                <span className="num font-bold">F12</span> درج + كاش على طول ·{" "}
                <span className="num font-bold">F9</span> تعليق على ترابيزة
              </p>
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

      {holdOpen && (
        <Modal label="تعليق الفاتورة على ترابيزة" onClose={() => setHoldOpen(false)}>
          <p className="mb-3 text-lg">
            الفاتورة <strong className="num">{egp(total)}</strong> هتتعلق وتقدر تكمّلها بعدين من «المعلقة».
          </p>
          <div className="mb-3 grid grid-cols-4 gap-2" role="group" aria-label="رقم الترابيزة">
            {["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12"].map((n) => (
              <button
                key={n}
                type="button"
                aria-pressed={tableLabel === n}
                onClick={() => setTableLabel(n)}
                className={`${chip(tableLabel === n)} num min-h-14 text-2xl font-extrabold`}
              >
                {n}
              </button>
            ))}
          </div>
          <Field label="أو اكتب رقم / اسم الترابيزة">
            <input
              className={inputCls}
              autoFocus
              placeholder="مثال: 5"
              value={tableLabel}
              onChange={(e) => setTableLabel(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && tableLabel.trim() && !hold.isPending) hold.mutate(tableLabel.trim());
              }}
            />
          </Field>
          {error && (
            <div className="mt-3">
              <Notice text={error} tone="error" />
            </div>
          )}
          <button
            type="button"
            className={`${btnGold} mt-4 min-h-16 w-full text-2xl`}
            disabled={!tableLabel.trim() || hold.isPending}
            onClick={() => hold.mutate(tableLabel.trim())}
          >
            {hold.isPending ? "جارٍ التعليق…" : "علّق الفاتورة"}
          </button>
        </Modal>
      )}
      {pinGate && (
        <ManagerPinModal
          title="خصم كبير"
          onClose={() => setPinGate(false)}
          onOk={() => {
            setPinGate(false);
            create.mutate(
              pendingSellRef.current ?? { method: payment, creditId: creditCustomerId, paidExact: false },
            );
            pendingSellRef.current = null;
          }}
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
