import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiResponse } from "../api";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../../server/src/actions";

const FIELDS = actionFields<typeof Actions>();
import { cairoToday, egp } from "../lib";
import { Card, Field, LoadError, Loading, Modal, Notice, SectionTitle, btnGhost, btnGold, inputCls } from "../components";

type StaffPay = ApiResponse<typeof api, "getPayroll">["staff"][number];
const KIND_LABELS: Record<string, string> = { bonus: "مكافأة", deduction: "خصم", advance: "سلفة" };
const RATE_LABELS: Record<string, string> = { hourly: "بالساعة", daily: "باليوم", monthly: "بالشهر" };

/** Monthly payroll: rates, overtime, bonuses/deductions/advances, payslip, mark paid. */
export function Payroll({ actor }: { actor: string }) {
  const queryClient = useQueryClient();
  const [month, setMonth] = useState(cairoToday().slice(0, 7));
  const [error, setError] = useState("");
  const [payslip, setPayslip] = useState<StaffPay | null>(null);
  const [newStaff, setNewStaff] = useState("");
  const q = useQuery({ queryKey: ["payroll", month], queryFn: () => api.getPayroll({ month }) });
  const invalidate = () => queryClient.invalidateQueries();
  const onErr = (e: unknown) => setError(e instanceof Error ? e.message : "تعذّر الحفظ");

  const saveRate = useMutation({
    mutationFn: async (args: { staffName: string; rateType: "hourly" | "daily" | "monthly"; rate: number; overtimeMultiplier: number; dailyHours: number; workDaysMonth: number; scheduledStart: string }) =>
      await api.saveStaffRate({ ...args, actor }),
    onSuccess: () => { setError(""); invalidate(); },
    onError: onErr,
  });
  const addAdj = useMutation({
    mutationFn: async (args: { staffName: string; kind: "bonus" | "deduction" | "advance"; amount: number; note: string }) =>
      await api.addPayrollAdjustment({ ...args, month, actor }),
    onSuccess: () => { setError(""); invalidate(); },
    onError: onErr,
  });
  const delAdj = useMutation({
    mutationFn: async (id: number) => await api.deletePayrollAdjustment({ id, actor }),
    onSuccess: invalidate,
    onError: onErr,
  });
  const markPaid = useMutation({
    mutationFn: async (args: { staffName: string; paid: boolean }) =>
      await api.markPayrollPaid({ ...args, month, actor }),
    onSuccess: () => { setError(""); invalidate(); },
    onError: onErr,
  });

  const exportCsv = () => {
    const rows = q.data?.staff ?? [];
    const csv = [
      "staff,month,hours,overtime_hours,days,base,overtime_pay,bonuses,deductions,advances,net,paid",
      ...rows.map((r) =>
        [r.staffName, month, r.hours, r.overtimeHours, r.days, r.basePay, r.overtimePay, r.bonuses, r.deductions, r.advances, r.net, r.paid ? "yes" : "no"].join(","),
      ),
    ].join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `al3rrab-payroll-${month}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Card>
      <SectionTitle ar="المرتبات" />
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-44 flex-1">
          <Field label="الشهر">
            <input type="month" aria-label="شهر المرتبات" className={inputCls} value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
          </Field>
        </div>
        <button type="button" className={btnGhost} onClick={exportCsv}>تصدير CSV</button>
      </div>
      {error && <div className="mt-3"><Notice text={error} tone="error" /></div>}
      {q.isPending ? (
        <Loading />
      ) : q.error ? (
        <LoadError message={String(q.error)} />
      ) : (
        <div className="mt-3 space-y-3">
          {q.data.staff.length === 0 && (
            <p className="text-lg text-[var(--dim)]">لسه مفيش موظفين — سجّل حضور من تبويب الدرج أو ضيف موظف تحت.</p>
          )}
          {q.data.staff.map((r) => (
            <StaffCard
              key={r.staffName}
              row={r}
              onSaveRate={(rateType, rate, mult, dailyHours, workDaysMonth, scheduledStart) =>
                saveRate.mutate({ staffName: r.staffName, rateType, rate, overtimeMultiplier: mult, dailyHours, workDaysMonth, scheduledStart })
              }
              onAddAdj={(kind, amount, note) => addAdj.mutate({ staffName: r.staffName, kind, amount, note })}
              onDelAdj={(id) => delAdj.mutate(id)}
              onMarkPaid={() => markPaid.mutate({ staffName: r.staffName, paid: !r.paid })}
              onPayslip={() => setPayslip(r)}
            />
          ))}
          <div className="flex flex-wrap items-end gap-2 border-t border-[var(--border)] pt-3">
            <div className="min-w-44 flex-1">
              <Field label="ضيف موظف (بيبدأ بمثال ٦٥٠٠ شهري — عدّله بعدين)">
                <input {...FIELDS.saveStaffRate.staffName} className={inputCls} placeholder="الاسم" value={newStaff} onChange={(e) => setNewStaff(e.target.value)} />
              </Field>
            </div>
            <button
              type="button"
              className={btnGold}
              disabled={!newStaff.trim() || saveRate.isPending}
              onClick={() => {
                saveRate.mutate({ staffName: newStaff.trim(), rateType: "monthly", rate: 6500, overtimeMultiplier: 1.5, dailyHours: 9, workDaysMonth: 26, scheduledStart: "" });
                setNewStaff("");
              }}
            >
              ضيف
            </button>
          </div>
        </div>
      )}

      {payslip && (
        <Modal label={`قسيمة مرتب ${payslip.staffName}`} onClose={() => setPayslip(null)}>
          <div id="receipt-print" className="bg-white p-5 text-black" dir="rtl">
            <p className="font-display text-center text-2xl font-bold">العرّاب</p>
            <p className="text-center text-sm">قسيمة مرتب — {month}</p>
            <div className="mt-3 space-y-1 text-base">
              <p className="flex justify-between"><span>الموظف</span><strong>{payslip.staffName}</strong></p>
              <p className="flex justify-between"><span>الأجر ({RATE_LABELS[payslip.rateType]})</span><span className="num">{egp(payslip.rate)}</span></p>
              <p className="flex justify-between"><span>ساعات العمل</span><span className="num">{payslip.hours} ساعة · {payslip.days} يوم</span></p>
              <p className="flex justify-between"><span>الأساسي</span><span className="num">{egp(payslip.basePay)}</span></p>
              <p className="flex justify-between"><span>أوفرتايم ({payslip.overtimeHours} ساعة × {payslip.overtimeMultiplier})</span><span className="num">{egp(payslip.overtimePay)}</span></p>
              <p className="flex justify-between"><span>مكافآت</span><span className="num">+ {egp(payslip.bonuses)}</span></p>
              <p className="flex justify-between"><span>خصومات</span><span className="num">− {egp(payslip.deductions)}</span></p>
              <p className="flex justify-between"><span>سلف</span><span className="num">− {egp(payslip.advances)}</span></p>
              <p className="flex justify-between"><span>خصم تأخير ({payslip.lateMinutes} دقيقة)</span><span className="num">− {egp(payslip.lateDeduction)}</span></p>
              <p className="flex justify-between border-t border-dashed border-neutral-400 pt-2 text-xl font-bold">
                <span>الصافي</span><span className="num">{egp(payslip.net)}</span>
              </p>
              <p className="text-center text-sm">{payslip.paid ? "اتدفع ✓" : "لسه ما اتدفعش"}</p>
            </div>
          </div>
          <button type="button" className={`${btnGold} mt-4 w-full`} onClick={() => window.print()}>
            طباعة القسيمة
          </button>
        </Modal>
      )}
    </Card>
  );
}

function StaffCard({
  row,
  onSaveRate,
  onAddAdj,
  onDelAdj,
  onMarkPaid,
  onPayslip,
}: {
  row: StaffPay;
  onSaveRate: (t: "hourly" | "daily" | "monthly", rate: number, mult: number, dailyHours: number, workDaysMonth: number, scheduledStart: string) => void;
  onAddAdj: (kind: "bonus" | "deduction" | "advance", amount: number, note: string) => void;
  onDelAdj: (id: number) => void;
  onMarkPaid: () => void;
  onPayslip: () => void;
}) {
  const [rateType, setRateType] = useState<"hourly" | "daily" | "monthly">(
    row.rateType === "daily" || row.rateType === "monthly" ? row.rateType : "hourly",
  );
  const [rate, setRate] = useState(String(row.rate || ""));
  const [mult, setMult] = useState(String(row.overtimeMultiplier));
  const [dailyHours, setDailyHours] = useState(String(row.dailyHours));
  const [workDays, setWorkDays] = useState(String(row.workDaysMonth));
  const [scheduledStart, setScheduledStart] = useState(row.scheduledStart);
  const [adjKind, setAdjKind] = useState<"bonus" | "deduction" | "advance">("bonus");
  const [adjAmount, setAdjAmount] = useState("");
  const [adjNote, setAdjNote] = useState("");

  return (
    <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg-deep)] p-3">
      <div className="flex flex-wrap items-center gap-2">
        <strong className="flex-1 text-xl">{row.staffName}</strong>
        {row.paid && <span className="rounded-full border border-[var(--good)] px-3 py-1 text-sm font-bold text-[var(--good)]">اتدفع ✓</span>}
        <span className="num font-display text-3xl font-bold text-[var(--accent)]">{egp(row.net)}</span>
      </div>
      <p className="mt-1 text-base text-[var(--dim)]">
        <span className="num">{row.hours}</span> ساعة ({row.days} يوم) · أوفرتايم <span className="num">{row.overtimeHours}</span> ساعة
        <br />
        أساسي <span className="num">{egp(row.basePay)}</span> + أوفرتايم <span className="num">{egp(row.overtimePay)}</span>
        <br />
        اليومي <span className="num font-bold">{egp(row.dailyRate)}</span> · الساعة{" "}
        <span className="num font-bold">{egp(row.hourlyRate)}</span> · شغل{" "}
        <span className="num">{row.dailyHours}</span> ساعات × <span className="num">{row.workDaysMonth}</span> يوم/شهر
        {row.bonuses > 0 && <> + مكافآت <span className="num">{egp(row.bonuses)}</span></>}
        {row.deductions > 0 && <> − خصم <span className="num">{egp(row.deductions)}</span></>}
        {row.advances > 0 && <> − سلف <span className="num">{egp(row.advances)}</span></>}
        {row.lateMinutes > 0 && <> − تأخير <span className="num">{row.lateMinutes}</span> دقيقة (<span className="num">{egp(row.lateDeduction)}</span>)</>}
      </p>

      <button
        type="button"
        className={`${btnGhost} mt-3 w-full`}
        onClick={() => {
          setRateType("monthly");
          setRate("6500");
          setDailyHours("9");
          setWorkDays("26");
          onSaveRate("monthly", 6500, Number(mult) || 1.5, 9, 26, scheduledStart);
        }}
      >
        مثال جاهز: ٦٥٠٠ شهري · ٩ ساعات · ٦ أيام شغل ويوم إجازة (يومي ٢٥٠ · ساعة ≈ ٢٧.٧٨)
      </button>
      <div className="mt-3 grid gap-2 sm:grid-cols-3">
        <Field label="نوع الأجر">
          <select aria-label={`نوع أجر ${row.staffName}`} className={inputCls} value={rateType} onChange={(e) => setRateType(e.target.value as "hourly" | "daily" | "monthly")}>
            <option value="hourly">بالساعة</option>
            <option value="daily">باليوم</option>
            <option value="monthly">بالشهر</option>
          </select>
        </Field>
        <Field label="الأجر (جنيه)">
          <input className={inputCls} inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} placeholder="0" />
        </Field>
        <Field label="معامل الأوفرتايم">
          <input className={inputCls} inputMode="decimal" value={mult} onChange={(e) => setMult(e.target.value)} placeholder="1.5" />
        </Field>
        <Field label="ساعات اليوم (الأوفرتايم بعدها)">
          <input className={inputCls} inputMode="decimal" value={dailyHours} onChange={(e) => setDailyHours(e.target.value)} placeholder="9" />
        </Field>
        <Field label="معاد بداية الشغل (لخصم التأخير)">
          <input type="time" aria-label="معاد بداية الشغل" className={inputCls} value={scheduledStart} onChange={(e) => setScheduledStart(e.target.value)} />
        </Field>
        <Field label="أيام الشغل في الشهر">
          <input className={inputCls} inputMode="decimal" value={workDays} onChange={(e) => setWorkDays(e.target.value)} placeholder="26" />
        </Field>
        <div className="flex items-end">
          <button
            type="button"
            className={`${btnGhost} w-full`}
            onClick={() => onSaveRate(rateType, Number(rate) || 0, Number(mult) || 1.5, Number(dailyHours) || 9, Number(workDays) || 26, scheduledStart)}
          >
            حفظ الأجر
          </button>
        </div>
      </div>

      {row.adjustments.length > 0 && (
        <ul className="mt-2 divide-y divide-[var(--border)]">
          {row.adjustments.map((a) => (
            <li key={a.id} className="flex items-center justify-between py-1.5 text-base">
              <span>{KIND_LABELS[a.kind] ?? a.kind}{a.note && <span className="text-[var(--dim)]"> · {a.note}</span>}</span>
              <span className="flex items-center gap-2">
                <span className="num font-bold">{egp(a.amount)}</span>
                <button type="button" aria-label="حذف البند" className="min-h-11 px-2 text-[var(--danger)]" onClick={() => onDelAdj(a.id)}>حذف</button>
              </span>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-2 grid gap-2 sm:grid-cols-4">
        <Field label="بند جديد">
          <select aria-label="نوع البند" className={inputCls} value={adjKind} onChange={(e) => setAdjKind(e.target.value as "bonus" | "deduction" | "advance")}>
            <option value="bonus">مكافأة</option>
            <option value="deduction">خصم</option>
            <option value="advance">سلفة</option>
          </select>
        </Field>
        <Field label="المبلغ">
          <input className={inputCls} inputMode="decimal" value={adjAmount} onChange={(e) => setAdjAmount(e.target.value)} placeholder="0" />
        </Field>
        <Field label="ملحوظة">
          <input className={inputCls} value={adjNote} onChange={(e) => setAdjNote(e.target.value)} />
        </Field>
        <div className="flex items-end">
          <button
            type="button"
            className={`${btnGhost} w-full`}
            disabled={!(Number(adjAmount) > 0)}
            onClick={() => { onAddAdj(adjKind, Number(adjAmount), adjNote.trim()); setAdjAmount(""); setAdjNote(""); }}
          >
            ضيف البند
          </button>
        </div>
      </div>

      <div className="mt-3 flex gap-2">
        <button type="button" className={`${btnGold} flex-1`} onClick={onPayslip}>قسيمة المرتب</button>
        <button type="button" className={`${btnGhost} flex-1`} onClick={onMarkPaid}>
          {row.paid ? "إلغاء علامة الدفع" : "علّم إنه اتدفع ✓"}
        </button>
      </div>
    </div>
  );
}
