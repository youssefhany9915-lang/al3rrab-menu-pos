import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Printer } from "lucide-react";
import { api, type ApiResponse } from "../api";
import { ORDER_TYPE_LABELS, PAYMENT_LABELS, cairoToday, categoryOf, egp, invNo, timeLabel } from "../lib";
import {
  Card,
  LoadError,
  Loading,
  Modal,
  More,
  Notice,
  Receipt,
  SectionTitle,
  btnGhost,
  btnGold,
  inputCls,
  type ReceiptData,
} from "../components";
import { Performance } from "./Performance";
import { Payroll } from "./Payroll";
import { ManagerPinModal, getDiscountThreshold, setDiscountThreshold } from "../security";
import { Field } from "../components";

type Order = ApiResponse<typeof api, "listOrders">["orders"][number];

export function Reports({ onGoInventory, cashier = "" }: { onGoInventory: () => void; cashier?: string }) {
  const queryClient = useQueryClient();
  const [date, setDate] = useState(cairoToday());
  const [error, setError] = useState("");
  const [receiptOrder, setReceiptOrder] = useState<Order | null>(null);
  const [cancelId, setCancelId] = useState<number | null>(null);
  const [threshold, setThreshold] = useState(String(getDiscountThreshold()));
  const [settingsMsg, setSettingsMsg] = useState("");
  const auditQ = useQuery({
    queryKey: ["audit"],
    queryFn: () => api.getAuditLog({ limit: 200 }),
  });
  const exportDay = useMutation({
    mutationFn: async () => await api.exportDay({ date, actor: cashier }),
    onSuccess: (data) => {
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `al3rrab-backup-${data.date}.json`;
      a.click();
      URL.revokeObjectURL(url);
      queryClient.invalidateQueries();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "تعذّر التصدير"),
  });
  const q = useQuery({ queryKey: ["orders", date], queryFn: () => api.listOrders({ date }) });
  const shiftQ = useQuery({ queryKey: ["shift"], queryFn: () => api.getShift({}) });
  const dayShifts = [
    ...(shiftQ.data?.current ? [shiftQ.data.current] : []),
    ...(shiftQ.data?.history ?? []),
  ].filter((sh) => sh.openedAt.slice(0, 10) === date || new Date(sh.openedAt).toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" }) === date);
  const setStatus = useMutation({
    mutationFn: async (args: { id: number; status: "completed" | "cancelled" }) =>
      await api.setOrderStatus({ ...args, actor: cashier }),
    onSuccess: () => { setError(""); queryClient.invalidateQueries(); },
    onError: (e) => setError(e instanceof Error ? e.message : "تعذّر تغيير حالة الطلب"),
  });

  if (q.isPending) return <Loading />;
  if (q.error) return <LoadError message={String(q.error)} />;
  const { orders, summary } = q.data;
  const isToday = date === cairoToday();

  const receiptData: ReceiptData | null = receiptOrder
    ? {
        orderId: receiptOrder.id,
        number: receiptOrder.number,
        createdAt: receiptOrder.createdAt,
        cashier: receiptOrder.cashier,
        orderType: receiptOrder.orderType,
        lines: receiptOrder.lines,
        subtotal: receiptOrder.subtotal,
        discount: receiptOrder.discount,
        total: receiptOrder.total,
        paymentMethod: receiptOrder.paymentMethod,
        paidAmount: receiptOrder.paidAmount,
        changeDue: receiptOrder.changeDue,
      }
    : null;

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      {/* الرقم الأهم */}
      <Card className="text-center">
        <p className="text-lg text-[var(--dim)]">{isToday ? "مبيعات النهاردة" : "مبيعات اليوم ده"}</p>
        <p className="num font-display mt-1 text-5xl font-bold text-[var(--accent)]">{egp(summary.total)}</p>
        <p className="mt-2 text-lg text-[var(--dim)]">
          <span className="num font-bold text-[var(--text)]">{summary.count}</span> فاتورة
          {summary.cancelled > 0 && (
            <> · <span className="num font-bold text-[var(--danger)]">{summary.cancelled}</span> ملغاة</>
          )}
        </p>
        <label className="mx-auto mt-4 block max-w-56 text-right">
          <span className="mb-1 block text-base text-[var(--dim)]">شوف يوم تاني</span>
          <input
            type="date"
            aria-label="اختيار يوم التقرير"
            className={inputCls}
            value={date}
            max={cairoToday()}
            onChange={(e) => e.target.value && setDate(e.target.value)}
          />
        </label>
      </Card>

      {error && <Notice text={error} tone="error" />}

      {/* فواتير اليوم */}
      <Card>
        <SectionTitle ar="الفواتير" />
        {orders.length === 0 ? (
          <p className="text-lg text-[var(--dim)]">لسه مفيش فواتير {isToday ? "النهاردة" : "في اليوم ده"}.</p>
        ) : (
          <ul className="divide-y divide-[var(--border)]">
            {orders.map((o) => (
              <li key={o.id} className="py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="num font-display text-lg font-bold text-[var(--accent)]">{invNo(o.id)}</span>
                  <span className="text-[var(--dim)]">{timeLabel(o.createdAt)}</span>
                  <span>{PAYMENT_LABELS[o.paymentMethod] ?? o.paymentMethod}</span>
                  <span className="num font-display mr-auto text-2xl font-bold">{egp(o.total)}</span>
                  {o.status === "cancelled" && <span className="font-bold text-[var(--danger)]">ملغاة</span>}
                </div>
                <p className="mt-1 text-base text-[var(--dim)]">
                  {o.lines.map((l) => `${l.nameAr} × ${l.qty}`).join(" · ")}
                  {o.discount > 0 && ` · خصم ${egp(o.discount)}`}
                  {o.paymentStatus !== "paid" && <span className="font-bold text-[var(--danger)]"> · لسه ما دفعش</span>}
                  {o.rating != null && <span> · تقييم {"⭐".repeat(o.rating)}</span>}
                </p>
                {o.note && <p className="mt-1 text-lg font-bold text-[var(--accent)]">⚠ {o.note}</p>}
                <div className="mt-2 flex gap-2">
                  <button type="button" className={btnGhost} onClick={() => setReceiptOrder(o)}>
                    <Printer size={16} /> الفاتورة
                  </button>
                  {o.status === "completed" ? (
                    <button
                      type="button"
                      className={`${btnGhost} text-[var(--danger)]`}
                      disabled={setStatus.isPending}
                      onClick={() => setCancelId(o.id)}
                    >
                      إلغاء
                    </button>
                  ) : (
                    <button type="button" className={btnGhost} disabled={setStatus.isPending} onClick={() => setStatus.mutate({ id: o.id, status: "completed" })}>
                      استعادة
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {dayShifts.length > 0 && (
        <Card>
          <SectionTitle ar="ورديات اليوم" />
          <ul className="divide-y divide-[var(--border)]">
            {dayShifts.map((sh) => (
              <li key={sh.id} className="py-2.5 text-base">
                <strong>{sh.openedBy || "—"}</strong>
                {sh.closedBy && <span className="text-[var(--dim)]"> · قفلها {sh.closedBy}</span>}
                <span className="text-[var(--dim)]"> · {sh.status === "open" ? "لسه مفتوحة" : "مقفولة"}</span>
                <span className="block text-[var(--dim)]">
                  مبيعات <span className="num font-bold text-[var(--text)]">{egp(sh.sales)}</span> ·{" "}
                  <span className="num">{sh.ordersCount}</span> طلب ·{" "}
                  {sh.variance == null ? "ما اتعدّش الدرج" : sh.variance < 0 ? <span className="font-bold text-[var(--danger)]">عجز {egp(Math.abs(sh.variance))}</span> : sh.variance > 0 ? `زيادة ${egp(sh.variance)}` : "الدرج مطابق ✓"}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <More>
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <SectionTitle ar="حسب طريقة الدفع" />
            {summary.byPayment.length === 0 ? (
              <p className="text-base text-[var(--dim)]">لا مبيعات.</p>
            ) : (
              <ul className="divide-y divide-[var(--border)]">
                {summary.byPayment.map((p) => (
                  <li key={p.method} className="flex items-center justify-between py-2.5 text-lg">
                    <span>{PAYMENT_LABELS[p.method] ?? p.method} <span className="num text-[var(--dim)]">· {p.count} فاتورة</span></span>
                    <span className="num font-bold">{egp(p.total)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card>
            <SectionTitle ar="حسب القسم" />
            {summary.byCategory.length === 0 ? (
              <p className="text-base text-[var(--dim)]">لا مبيعات.</p>
            ) : (
              <ul className="divide-y divide-[var(--border)]">
                {summary.byCategory.map((c) => (
                  <li key={c.category} className="flex items-center justify-between py-2.5 text-lg">
                    <span>{categoryOf(c.category).ar} <span className="num text-[var(--dim)]">· {c.qty} صنف</span></span>
                    <span className="num font-bold">{egp(c.total)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
        <p className="text-base text-[var(--dim)]">
          متوسط الفاتورة:{" "}
          <span className="num font-bold text-[var(--text)]">
            {summary.count ? egp(Math.round((summary.total / summary.count) * 100) / 100) : "—"}
          </span>
          {" · "}أنواع الطلبات بتظهر في الفاتورة نفسها ({Object.values(ORDER_TYPE_LABELS).join(" / ")}).
        </p>
        <Performance onGoInventory={onGoInventory} />
        <p className="text-base text-[var(--dim)]">عملاء كارت اللويالتي وعلاماتهم في شاشة «بيع» ← «اللويالتي».</p>
        <Payroll actor={cashier} />
        <Card>
          <SectionTitle ar="نسخة احتياطية يومية" />
          <p className="mb-3 text-base text-[var(--dim)]">نزّل مبيعات اليوم المختار والمخزون الحالي في ملف واحد.</p>
          <button type="button" className={`${btnGold} w-full`} disabled={exportDay.isPending} onClick={() => exportDay.mutate()}>
            {exportDay.isPending ? "جارٍ التجهيز…" : `تصدير نسخة ${date}`}
          </button>
        </Card>
        <Card>
          <SectionTitle ar="إعدادات المدير" />
          <Field label="حد الخصم الكبير % (فوقه يطلب رمز مدير)">
            <input className={inputCls} inputMode="decimal" value={threshold} onChange={(e) => setThreshold(e.target.value)} />
          </Field>
          <p className="mt-2 text-base text-[var(--dim)]">
            أكواد دخول الفريق وصلاحياتهم بتتظبط من تبويب «الفريق» فوق.
          </p>
          {settingsMsg && <div className="mt-3"><Notice text={settingsMsg} tone="success" /></div>}
          <button
            type="button"
            className={`${btnGold} mt-3 w-full`}
            onClick={() => {
              const t = Number(threshold);
              if (t > 0 && t <= 100) setDiscountThreshold(t);
              setSettingsMsg("اتحفظت الإعدادات ✓");
            }}
          >
            حفظ الإعدادات
          </button>
        </Card>
        <Card>
          <SectionTitle ar="سجل التدقيق" />
          <p className="mb-2 text-base text-[var(--dim)]">كل عملية مسجلة بمين عملها وامتى — السجل ما بيتمسحش ولا بيتعدل.</p>
          {auditQ.isPending ? (
            <p className="text-[var(--dim)]">جارٍ التحميل…</p>
          ) : auditQ.data && auditQ.data.entries.length > 0 ? (
            <ul className="max-h-96 divide-y divide-[var(--border)] overflow-y-auto">
              {auditQ.data.entries.map((e) => (
                <li key={e.id} className="py-2 text-base">
                  <strong>{e.action}</strong> · {e.actor}
                  {e.details && <span className="text-[var(--dim)]"> · {e.details}</span>}
                  <span className="block text-sm text-[var(--dim)]">{new Date(e.createdAt).toLocaleString("ar-EG", { timeZone: "Africa/Cairo" })}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[var(--dim)]">لسه مفيش عمليات مسجلة.</p>
          )}
        </Card>
      </More>

      {cancelId != null && (
        <ManagerPinModal
          title="إلغاء فاتورة"
          onClose={() => setCancelId(null)}
          onOk={() => {
            setStatus.mutate({ id: cancelId, status: "cancelled" });
            setCancelId(null);
          }}
        />
      )}
      {receiptData && (
        <Modal label={`فاتورة ${invNo(receiptData.orderId)}`} onClose={() => setReceiptOrder(null)}>
          <Receipt data={receiptData} />
          <button type="button" className={`${btnGold} mt-4 w-full`} onClick={() => window.print()}>
            <Printer size={18} /> طباعة
          </button>
        </Modal>
      )}
    </div>
  );
}
