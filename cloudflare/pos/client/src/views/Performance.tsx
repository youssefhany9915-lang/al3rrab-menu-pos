import { useQuery } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import { api } from "../api";
import { PAYMENT_LABELS, egp, varianceLabel } from "../lib";
import { Card, LoadError, Loading, SectionTitle, Stat } from "../components";

export function Performance({ onGoInventory }: { onGoInventory: () => void }) {
  const dash = useQuery({ queryKey: ["dashboard"], queryFn: () => api.getDashboard({}) });
  const perf = useQuery({ queryKey: ["performance"], queryFn: () => api.getPerformance({}) });

  if (dash.isPending || perf.isPending) return <Loading />;
  if (dash.error) return <LoadError message={String(dash.error)} />;
  if (perf.error) return <LoadError message={String(perf.error)} />;
  const d = dash.data;
  const p = perf.data;
  const maxDay = Math.max(1, ...p.days.map((x) => x.total));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Stat label="مبيعات اليوم" en="TODAY SALES" value={egp(d.today.sales)} />
        <Stat label="طلبات اليوم" en="ORDERS" value={String(d.today.ordersCount)} />
        <Stat label="مبيعات آخر ٧ أيام" en="7-DAY SALES" value={egp(p.weekTotal)} />
        <Stat label="قيمة مخزون الخامات" en="STOCK VALUE" value={egp(d.inventoryValue)} />
      </div>

      {d.alerts.length > 0 && (
        <Card className="border-[var(--danger)]">
          <SectionTitle ar="تنبيهات تحتاج تصرف" en="ALERTS" />
          <ul className="space-y-1.5">
            {d.alerts.map((a) => (
              <li key={a.id} className="flex items-center gap-2 text-sm">
                <AlertTriangle size={15} className="shrink-0 text-[var(--danger)]" />
                <span>
                  {a.status === "out" ? (
                    <>
                      <strong>عجز:</strong> {a.name} نافد تمامًا
                    </>
                  ) : (
                    <>
                      <strong>منخفض:</strong> {a.name} — المتبقي{" "}
                      <span className="num">{a.qty}</span> {a.unit} (الحد الأدنى{" "}
                      <span className="num">{a.minLevel}</span>)
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>
          <button
            type="button"
            onClick={onGoInventory}
            className="mt-3 text-sm font-bold text-[var(--accent)] underline"
          >
            فتح المخزون لمعالجة التنبيهات
          </button>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <SectionTitle ar="مبيعات آخر ٧ أيام" en="LAST 7 DAYS" />
          <div className="flex h-36 items-end gap-2" role="img" aria-label="رسم بياني لمبيعات آخر سبعة أيام">
            {p.days.map((day) => (
              <div key={day.date} className="flex flex-1 flex-col items-center gap-1">
                <span className="num text-[11px] text-[var(--dim)]">{day.total > 0 ? Math.round(day.total) : ""}</span>
                <div
                  className="w-full rounded-t bg-[var(--accent)]"
                  style={{ height: `${Math.max(3, (day.total / maxDay) * 90)}px`, opacity: day.total ? 1 : 0.25 }}
                />
                <span className="text-[11px] text-[var(--dim)]">
                  {new Date(`${day.date}T12:00:00`).toLocaleDateString("ar-EG", {
                    timeZone: "Africa/Cairo",
                    weekday: "short",
                  })}
                </span>
              </div>
            ))}
          </div>
          <p className="mt-2 text-sm text-[var(--dim)]">
            إجمالي الأسبوع: <span className="num font-bold text-[var(--text)]">{egp(p.weekTotal)}</span> من{" "}
            <span className="num font-bold text-[var(--text)]">{p.weekOrders}</span> طلب
            {p.peakHour && (
              <>
                {" "}· ساعة الذروة اليوم: <span className="num font-bold text-[var(--text)]">{p.peakHour}</span>
              </>
            )}
          </p>
        </Card>

        <Card>
          <SectionTitle ar="حالة الدرج الآن" en="DRAWER NOW" />
          {d.shift ? (
            <div className="space-y-1.5 text-sm">
              <p className="flex justify-between">
                <span className="text-[var(--dim)]">المتوقع في الدرج</span>
                <span className="num font-display text-xl font-bold text-[var(--accent)]">{egp(d.shift.expectedCash)}</span>
              </p>
              <p className="flex justify-between">
                <span className="text-[var(--dim)]">مبيعات نقدية بالوردية</span>
                <span className="num">{egp(d.shift.cashSales)}</span>
              </p>
              <p className="flex justify-between">
                <span className="text-[var(--dim)]">مصروفات</span>
                <span className="num">{egp(d.shift.expenses)}</span>
              </p>
              {d.shift.variance != null ? (
                <p
                  className={`pt-1 font-bold ${
                    d.shift.variance < 0 ? "text-[var(--danger)]" : d.shift.variance > 0 ? "text-[var(--good)]" : ""
                  }`}
                >
                  آخر عدّ: {varianceLabel(d.shift.variance).text}
                </p>
              ) : (
                <p className="pt-1 text-[var(--dim)]">لم يُعدّ الدرج بعد في هذه الوردية.</p>
              )}
            </div>
          ) : (
            <p className="text-sm text-[var(--dim)]">
              لا توجد وردية مفتوحة — افتح وردية من تبويب «الدرج» لبدء تتبع الكاش والعجز.
            </p>
          )}
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <SectionTitle ar="الأكثر مبيعًا بالساعة (النهاردة)" />
          {p.hourlyBest.length === 0 ? (
            <p className="text-sm text-[var(--dim)]">لا مبيعات النهاردة بعد.</p>
          ) : (
            <ul className="divide-y divide-[var(--border)]">
              {p.hourlyBest.map((h) => (
                <li key={h.hour} className="flex items-center justify-between py-2 text-base">
                  <span>
                    <span className="num font-bold text-[var(--accent)]">{h.hour}:00</span> · {h.nameAr}
                    <span className="num text-[var(--dim)]"> · {h.qty} مرة</span>
                  </span>
                  <span className="num font-bold">{egp(h.total)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card>
          <SectionTitle ar="تقييم العملاء" />
          {p.ratingCount === 0 ? (
            <p className="text-base text-[var(--dim)]">لسه مفيش تقييمات — التقييم بيظهر للعميل بعد الاستلام على شاشة الاستلام.</p>
          ) : (
            <p className="text-center">
              <span className="num font-display text-5xl font-bold text-[var(--accent)]">{p.ratingAvg}</span>
              <span className="block text-2xl">{"⭐".repeat(Math.round(p.ratingAvg ?? 0))}</span>
              <span className="text-base text-[var(--dim)]">من <span className="num">{p.ratingCount}</span> تقييم الأسبوع ده</span>
            </p>
          )}
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <SectionTitle ar="الأكثر مبيعًا هذا الأسبوع" en="TOP SELLERS" />
          {p.topItems.length === 0 ? (
            <p className="text-sm text-[var(--dim)]">لا مبيعات بعد هذا الأسبوع.</p>
          ) : (
            <ol className="divide-y divide-[var(--border)]">
              {p.topItems.map((t, i) => (
                <li key={`${t.nameEn}-${i}`} className="flex items-center justify-between py-2 text-sm">
                  <span>
                    <span className="num font-bold text-[var(--accent)]">{i + 1}.</span> {t.nameAr}
                    <span className="num text-[var(--dim)]"> · {t.qty} مرة</span>
                  </span>
                  <span className="num font-bold">{egp(t.total)}</span>
                </li>
              ))}
            </ol>
          )}
        </Card>
        <Card>
          <SectionTitle ar="الأداء حسب الكاشير والدفع" en="BY CASHIER & PAYMENT" />
          {p.byCashier.length === 0 ? (
            <p className="text-sm text-[var(--dim)]">لا مبيعات بعد هذا الأسبوع.</p>
          ) : (
            <>
              <ul className="divide-y divide-[var(--border)]">
                {p.byCashier.map((c) => (
                  <li key={c.cashier} className="flex items-center justify-between py-2 text-sm">
                    <span>
                      {c.cashier}
                      <span className="num text-[var(--dim)]"> · {c.count} فاتورة</span>
                    </span>
                    <span className="num font-bold">{egp(c.total)}</span>
                  </li>
                ))}
              </ul>
              <ul className="mt-2 divide-y divide-[var(--border)] border-t border-[var(--border)]">
                {p.byPayment.map((pay) => (
                  <li key={pay.method} className="flex items-center justify-between py-2 text-sm">
                    <span>
                      {PAYMENT_LABELS[pay.method] ?? pay.method}
                      <span className="num text-[var(--dim)]"> · {pay.count} فاتورة</span>
                    </span>
                    <span className="num font-bold">{egp(pay.total)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
