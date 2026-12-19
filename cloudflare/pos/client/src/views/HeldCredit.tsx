import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiResponse } from "../api";
import { dateTimeLabel, egp, timeLabel } from "../lib";
import { Card, Field, LoadError, Loading, Modal, Notice, btnGhost, btnGold, inputCls } from "../components";
import { chipCls, type CartLine } from "./ItemGrid";

export type HeldSnapshot = {
  lines: CartLine[];
  discount: string;
  discountPct: number;
  orderType: "dine_in" | "takeaway" | "delivery";
  note: string;
  phone: string;
  optIn: boolean;
};

export type HeldInvoice = ApiResponse<typeof api, "listHeldInvoices">["held"][number];
export type CreditCustomer = ApiResponse<typeof api, "listCreditCustomers">["customers"][number];

export function useHeld() {
  return useQuery({
    queryKey: ["held"],
    queryFn: () => api.listHeldInvoices({}),
    refetchInterval: 10000,
  });
}

export function useCredit() {
  return useQuery({
    queryKey: ["credit"],
    queryFn: () => api.listCreditCustomers({}),
    refetchInterval: 15000,
  });
}

function heldSummary(h: HeldInvoice): string {
  try {
    const snap = JSON.parse(h.cartJson) as HeldSnapshot;
    return snap.lines.map((l) => `${l.item.nameAr} × ${l.qty}`).join(" · ");
  } catch {
    return "";
  }
}

/** F9 parked invoices: one big tile per table, tap to bring it back. */
export function HeldInvoices({
  actor,
  cartBusy,
  onResume,
}: {
  actor: string;
  cartBusy: boolean;
  onResume: (h: HeldInvoice) => void;
}) {
  const queryClient = useQueryClient();
  const q = useHeld();
  const [error, setError] = useState("");
  const [cancelId, setCancelId] = useState<number | null>(null);
  const del = useMutation({
    mutationFn: async (id: number) => await api.deleteHeldInvoice({ id, actor }),
    onSuccess: () => {
      setCancelId(null);
      queryClient.invalidateQueries();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "تعذّر الإلغاء"),
  });

  if (q.isPending) return <Loading />;
  if (q.error) return <LoadError message={String(q.error)} />;
  const held = q.data.held;

  return (
    <div className="mx-auto max-w-3xl space-y-3">
      <h2 className="font-display text-2xl font-bold">فواتير معلقة على الترابيزات</h2>
      {cartBusy && held.length > 0 && (
        <Notice text="فيه فاتورة مفتوحة في البيع دلوقتي — خلّصها أو علّقها بـ F9 الأول قبل ما ترجّع واحدة معلقة." />
      )}
      {error && <Notice text={error} tone="error" />}
      {held.length === 0 ? (
        <Card>
          <p className="py-3 text-center text-xl text-[var(--dim)]">
            مفيش فواتير معلقة. وانت بتبيع دوس <strong className="num">F9</strong> واختار رقم الترابيزة.
          </p>
        </Card>
      ) : (
        held.map((h) => (
          <Card key={h.id}>
            <div className="flex flex-wrap items-center gap-3">
              <span className="flex min-h-16 min-w-16 items-center justify-center rounded-[var(--radius)] bg-[var(--accent)] px-3 text-2xl font-extrabold text-[var(--on-accent)]">
                ترابيزة <span className="num mr-1">{h.tableLabel}</span>
              </span>
              <div className="min-w-0 flex-1">
                <p className="num text-3xl font-extrabold text-[var(--accent)]">{egp(h.total)}</p>
                <p className="truncate text-base text-[var(--dim)]">{heldSummary(h)}</p>
                <p className="text-sm text-[var(--dim)]">
                  اتعلقت {timeLabel(h.createdAt)}
                  {h.cashier ? ` · ${h.cashier}` : ""}
                </p>
              </div>
            </div>
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                className={`${btnGold} min-h-16 flex-1 text-2xl`}
                disabled={cartBusy}
                onClick={() => onResume(h)}
              >
                كمّل الفاتورة
              </button>
              <button
                type="button"
                className={`${btnGhost} text-[var(--danger)]`}
                onClick={() => setCancelId(h.id)}
              >
                إلغاء
              </button>
            </div>
          </Card>
        ))
      )}
      {cancelId != null && (
        <Modal label="إلغاء الفاتورة المعلقة؟" onClose={() => setCancelId(null)}>
          <p className="text-lg">الفاتورة هتتمسح ومش هتتباع. متأكد؟</p>
          <div className="mt-4 space-y-2">
            <button
              type="button"
              className={`${btnGold} min-h-16 w-full text-2xl`}
              disabled={del.isPending}
              onClick={() => del.mutate(cancelId)}
            >
              أيوه، إلغاء
            </button>
            <button type="button" className={`${btnGhost} w-full`} onClick={() => setCancelId(null)}>
              تراجع
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

/** Regulars who pay later: balance per person, repay, statement. */
export function CreditCustomers({ actor }: { actor: string }) {
  const queryClient = useQueryClient();
  const q = useCredit();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [opening, setOpening] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [payFor, setPayFor] = useState<CreditCustomer | null>(null);
  const [payAmount, setPayAmount] = useState("");
  const [payMethod, setPayMethod] = useState<"cash" | "card" | "instapay">("cash");
  const [chargeFor, setChargeFor] = useState<CreditCustomer | null>(null);
  const [chargeAmount, setChargeAmount] = useState("");
  const [chargeNote, setChargeNote] = useState("");
  const [openId, setOpenId] = useState<number | null>(null);

  const invalidate = () => queryClient.invalidateQueries();
  const add = useMutation({
    mutationFn: async () =>
      await api.addCreditCustomer({
        name: name.trim(),
        phone: phone.trim(),
        note: "",
        openingBalance: Number(opening) || 0,
        actor,
      }),
    onSuccess: (res) => {
      setName("");
      setPhone("");
      setOpening("");
      setError("");
      setDone(`اتضاف «${res.name}» في عملاء الآجل ✓`);
      invalidate();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "تعذّر الإضافة"),
  });
  const pay = useMutation({
    mutationFn: async () =>
      await api.recordCreditPayment({
        customerId: payFor!.id,
        amount: Number(payAmount) || 0,
        method: payMethod,
        note: "",
        actor,
      }),
    onSuccess: (res) => {
      setDone(
        res.balance > 0
          ? `اتسجل السداد ✓ — باقي على ${payFor!.name} ${egp(res.balance)}`
          : `${payFor!.name} سدّد كل اللي عليه ✓`,
      );
      setPayFor(null);
      setPayAmount("");
      setError("");
      invalidate();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "تعذّر تسجيل السداد"),
  });
  const charge = useMutation({
    mutationFn: async () =>
      await api.recordCreditCharge({
        customerId: chargeFor!.id,
        amount: Number(chargeAmount) || 0,
        note: chargeNote.trim(),
        actor,
      }),
    onSuccess: (res) => {
      setDone(`اتسجل المبلغ ✓ — على ${chargeFor!.name} دلوقتي ${egp(res.balance)}`);
      setChargeFor(null);
      setChargeAmount("");
      setChargeNote("");
      setError("");
      invalidate();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "تعذّر تسجيل المبلغ"),
  });

  if (q.isPending) return <Loading />;
  if (q.error) return <LoadError message={String(q.error)} />;
  const { customers, totalDue } = q.data;

  return (
    <div className="mx-auto max-w-3xl space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-display text-2xl font-bold">عملاء آجل ثابتين</h2>
        {totalDue > 0 && (
          <p className="text-lg">
            إجمالي اللي برّه: <strong className="num text-2xl text-[var(--danger)]">{egp(totalDue)}</strong>
          </p>
        )}
      </div>
      {done && <Notice text={done} tone="success" />}
      {error && <Notice text={error} tone="error" />}

      <Card>
        <p className="mb-3 text-lg font-bold">عميل آجل جديد</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="الاسم">
            <input className={inputCls} placeholder="مثال: أستاذ محمد" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="الموبايل (اختياري)">
            <input className={inputCls} inputMode="tel" placeholder="01xxxxxxxxx" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </Field>
          <Field label="عليه من قبل كده؟ (جنيه)">
            <input className={inputCls} inputMode="decimal" placeholder="0" value={opening} onChange={(e) => setOpening(e.target.value)} />
          </Field>
        </div>
        <button
          type="button"
          className={`${btnGold} mt-3 min-h-16 w-full text-2xl`}
          disabled={name.trim().length < 2 || add.isPending}
          onClick={() => {
            setDone("");
            add.mutate();
          }}
        >
          ضيف العميل
        </button>
      </Card>

      {customers.length === 0 ? (
        <Card>
          <p className="py-3 text-center text-xl text-[var(--dim)]">
            لسه مفيش عملاء آجل. ضيف أول عميل من فوق، وبعدين وانت بتبيع اختار «آجل» واختاره.
          </p>
        </Card>
      ) : (
        customers.map((c) => (
          <Card key={c.id}>
            <div className="flex flex-wrap items-center gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-2xl font-extrabold">
                  {c.name}
                  {c.phone && <span className="num mr-2 text-base font-normal text-[var(--dim)]">{c.phone}</span>}
                </p>
                <p className="text-base text-[var(--dim)]">
                  خد آجل <span className="num">{egp(c.totalCharged)}</span> · سدّد{" "}
                  <span className="num">{egp(c.totalPaid)}</span>
                </p>
              </div>
              <div className="text-left">
                <p className="text-sm text-[var(--dim)]">المستحق</p>
                <p className={`num text-4xl font-extrabold ${c.balance > 0 ? "text-[var(--danger)]" : "text-[var(--good)]"}`}>
                  {egp(c.balance)}
                </p>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                className={`${btnGold} min-h-14 flex-1 text-xl`}
                disabled={c.balance <= 0}
                onClick={() => {
                  setPayFor(c);
                  setPayAmount(String(c.balance));
                  setPayMethod("cash");
                  setError("");
                }}
              >
                سداد
              </button>
              <button
                type="button"
                className={`${btnGhost} min-h-14 flex-1 text-lg`}
                onClick={() => {
                  setChargeFor(c);
                  setChargeAmount("");
                  setChargeNote("");
                  setError("");
                }}
              >
                ضيف مبلغ آجل
              </button>
              <button type="button" className={`${btnGhost} min-h-14 text-lg`} onClick={() => setOpenId(openId === c.id ? null : c.id)}>
                الكشف
              </button>
            </div>
            {openId === c.id && (
              <ul className="mt-3 divide-y divide-[var(--border)]">
                {c.history.length === 0 && <li className="py-2 text-base text-[var(--dim)]">مفيش حركات لسه.</li>}
                {c.history.map((h) => (
                  <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-base">
                    <span>
                      <strong className={h.kind === "charge" ? "text-[var(--danger)]" : "text-[var(--good)]"}>
                        {h.kind === "charge" ? "آجل" : "سداد"}
                      </strong>
                      {h.note && <span className="text-[var(--dim)]"> · {h.note}</span>}
                      <span className="block text-sm text-[var(--dim)]">
                        {dateTimeLabel(h.createdAt)}
                        {h.actor ? ` · ${h.actor}` : ""}
                      </span>
                    </span>
                    <span className="num text-lg font-bold">
                      {h.kind === "charge" ? "+" : "−"} {egp(h.amount)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        ))
      )}

      {payFor && (
        <Modal label={`سداد — ${payFor.name}`} onClose={() => setPayFor(null)}>
          <p className="mb-3 text-lg">
            المستحق عليه <strong className="num text-[var(--danger)]">{egp(payFor.balance)}</strong>
          </p>
          <Field label="دفع كام؟ (جنيه)">
            <input className={inputCls} inputMode="decimal" autoFocus value={payAmount} onChange={(e) => setPayAmount(e.target.value)} />
          </Field>
          <div className="mt-3 grid grid-cols-3 gap-2" role="group" aria-label="طريقة السداد">
            {([["cash", "نقدي"], ["card", "بطاقة"], ["instapay", "إنستاباي"]] as const).map(([v, label]) => (
              <button key={v} type="button" aria-pressed={payMethod === v} onClick={() => setPayMethod(v)} className={chipCls(payMethod === v)}>
                {label}
              </button>
            ))}
          </div>
          {payMethod === "cash" && (
            <p className="mt-2 text-base text-[var(--dim)]">السداد النقدي هيدخل في حساب الدرج بتاع الوردية المفتوحة.</p>
          )}
          {error && (
            <div className="mt-3">
              <Notice text={error} tone="error" />
            </div>
          )}
          <button
            type="button"
            className={`${btnGold} mt-4 min-h-16 w-full text-2xl`}
            disabled={!(Number(payAmount) > 0) || pay.isPending}
            onClick={() => pay.mutate()}
          >
            سجّل السداد
          </button>
        </Modal>
      )}

      {chargeFor && (
        <Modal label={`مبلغ آجل — ${chargeFor.name}`} onClose={() => setChargeFor(null)}>
          <Field label="المبلغ (جنيه)">
            <input className={inputCls} inputMode="decimal" autoFocus placeholder="0" value={chargeAmount} onChange={(e) => setChargeAmount(e.target.value)} />
          </Field>
          <div className="mt-3">
            <Field label="ملحوظة (اختياري)">
              <input className={inputCls} placeholder="مثال: فاتورة امبارح" value={chargeNote} onChange={(e) => setChargeNote(e.target.value)} />
            </Field>
          </div>
          {error && (
            <div className="mt-3">
              <Notice text={error} tone="error" />
            </div>
          )}
          <button
            type="button"
            className={`${btnGold} mt-4 min-h-16 w-full text-2xl`}
            disabled={!(Number(chargeAmount) > 0) || charge.isPending}
            onClick={() => charge.mutate()}
          >
            سجّل المبلغ
          </button>
        </Modal>
      )}
    </div>
  );
}
