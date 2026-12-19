import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { actionFields } from "../shims";
import type { Actions } from "../../../server/src/actions";
import { api } from "../api";
import { dateTimeLabel, egp, timeLabel, varianceLabel } from "../lib";
import { Card, Field, LoadError, Loading, Modal, More, Notice, btnGhost, btnGold, inputCls } from "../components";
import { Attendance } from "./Attendance";
import { openCashDrawer } from "../drawer";

const FIELDS = actionFields<typeof Actions>();

const OPENING_ITEMS = ["عدّيت الدرج", "الماكينة شغالة ونضيفة", "الخامات الأساسية موجودة", "الكوبايات والأغطية جاهزة"];
const CLOSING_ITEMS = ["عدّيت الدرج وسجلته", "نضفت الماكينة والبار", "قفلت الخامات وحفظتها", "طفيت الأجهزة"];

function Checklist({
  title,
  items,
  checks,
  setChecks,
}: {
  title: string;
  items: string[];
  checks: Record<string, boolean>;
  setChecks: (c: Record<string, boolean>) => void;
}) {
  return (
    <div className="mt-3">
      <p className="mb-1 text-lg font-bold">{title}</p>
      {items.map((item) => (
        <label key={item} className="flex min-h-12 items-center gap-3 text-lg">
          <input
            type="checkbox"
            className="h-6 w-6"
            checked={!!checks[item]}
            onChange={(e) => setChecks({ ...checks, [item]: e.target.checked })}
          />
          <span className={checks[item] ? "text-[var(--dim)] line-through" : ""}>{item}</span>
        </label>
      ))}
    </div>
  );
}

export function Drawer({ cashier = "", manager = true }: { cashier?: string; manager?: boolean }) {
  const queryClient = useQueryClient();
  const shiftQ = useQuery({ queryKey: ["shift"], queryFn: () => api.getShift({}) });
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const [floatStr, setFloatStr] = useState("");
  const [countStr, setCountStr] = useState("");
  const [moveKind, setMoveKind] = useState<"expense" | "cash_in">("expense");
  const [moveAmount, setMoveAmount] = useState("");
  const [moveNote, setMoveNote] = useState("");
  const [error, setError] = useState("");
  const [confirmClose, setConfirmClose] = useState(false);
  const [handover, setHandover] = useState("");
  const [openChecks, setOpenChecks] = useState<Record<string, boolean>>({});
  const [closeChecks, setCloseChecks] = useState<Record<string, boolean>>({});
  const [endOpen, setEndOpen] = useState(false);
  const [drawerMsg, setDrawerMsg] = useState("");
  const attendanceQ = useQuery({ queryKey: ["attendance"], queryFn: () => api.getAttendance({}) });
  const payrollQ = useQuery({
    queryKey: ["payroll", new Date().toISOString().slice(0, 7)],
    queryFn: () => api.getPayroll({ month: new Date().toISOString().slice(0, 7) }),
  });
  const invQ = useQuery({ queryKey: ["inventory"], queryFn: () => api.getInventory({}) });

  const invalidate = () => queryClient.invalidateQueries();
  const open = useMutation({
    mutationFn: async () => await api.openShift({ openingFloat: Number(floatStr) || 0, cashier, openingChecklist: JSON.stringify(openChecks) }),
    onSuccess: () => { setFloatStr(""); setError(""); invalidate(); },
    onError: (e) => setError(e instanceof Error ? e.message : "تعذّر فتح الوردية"),
  });
  const count = useMutation({
    mutationFn: async () => await api.countCash({ countedCash: Number(countStr) || 0, actor: cashier }),
    onSuccess: () => { setError(""); invalidate(); },
    onError: (e) => setError(e instanceof Error ? e.message : "تعذّر حفظ العدّ"),
  });
  const move = useMutation({
    mutationFn: async () => await api.addCashMovement({ kind: moveKind, amount: Number(moveAmount) || 0, note: moveNote.trim(), actor: cashier }),
    onSuccess: () => { setMoveAmount(""); setMoveNote(""); setError(""); invalidate(); },
    onError: (e) => setError(e instanceof Error ? e.message : "تعذّر تسجيل الحركة"),
  });
  const close = useMutation({
    mutationFn: async () => {
      if (countStr.trim() !== "") {
        await api.countCash({ countedCash: Number(countStr) || 0, actor: cashier });
      }
      return await api.closeShift({ cashier, handoverNote: handover.trim(), closingChecklist: JSON.stringify(closeChecks) });
    },
    onSuccess: () => { setConfirmClose(false); setEndOpen(false); setCountStr(""); setHandover(""); setError(""); invalidate(); },
    onError: (e) => setError(e instanceof Error ? e.message : "تعذّر إغلاق الوردية"),
  });

  if (shiftQ.isPending) return <Loading />;
  if (shiftQ.error) return <LoadError message={String(shiftQ.error)} />;
  const { current, history } = shiftQ.data;

  if (!current) {
    return (
      <div className="mx-auto max-w-md space-y-4">
        <Attendance cashier={cashier} manager={manager} />
        <Card>
          <h2 className="font-display mb-2 text-2xl font-bold">افتح الوردية</h2>
          <p className="mb-4 text-lg text-[var(--dim)]">عدّ الفلوس اللي في الدرج دلوقتي واكتبها هنا.</p>
          {history[0]?.handoverNote && (
            <div className="mb-4 rounded-[var(--radius)] border-2 border-[var(--accent)] bg-[var(--bg-deep)] p-3">
              <p className="text-base font-bold text-[var(--accent)]">
                ملحوظة تسليم من {history[0].closedBy || "الوردية اللي فاتت"}:
              </p>
              <p className="text-xl">{history[0].handoverNote}</p>
            </div>
          )}
          <Field label="الفلوس اللي في الدرج (جنيه)">
            <input {...FIELDS.openShift.openingFloat} className={inputCls} inputMode="decimal" placeholder="مثال: 500" value={floatStr} onChange={(e) => setFloatStr(e.target.value)} />
          </Field>
          <Checklist title="قائمة الفتح" items={OPENING_ITEMS} checks={openChecks} setChecks={setOpenChecks} />
          <button type="button" className={`${btnGold} mt-4 min-h-16 w-full text-2xl`} disabled={open.isPending} onClick={() => open.mutate()}>
            افتح الوردية
          </button>
          {error && <div className="mt-3"><Notice text={error} tone="error" /></div>}
        </Card>
        {manager && history.length > 0 && (
          <More label="حضور وورديات سابقة">
            <Card>
              <ul className="divide-y divide-[var(--border)]">
                {history.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-base">
                    <span>
                      {dateTimeLabel(s.openedAt)}
                      {s.openedBy && <span className="text-[var(--dim)]"> · فتحها {s.openedBy}</span>}
                      {s.closedBy && <span className="text-[var(--dim)]"> · قفلها {s.closedBy}</span>}
                      <span className="block text-sm text-[var(--dim)]">مبيعات <span className="num">{egp(s.sales)}</span> · <span className="num">{s.ordersCount}</span> طلب</span>
                    </span>
                    {s.countedCash != null && s.variance != null ? (
                      <span className={`font-bold ${s.variance < 0 ? "text-[var(--danger)]" : "text-[var(--good)]"}`}>{varianceLabel(s.variance).text}</span>
                    ) : (
                      <span className="text-[var(--dim)]">ما اتعدّش</span>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          </More>
        )}
      </div>
    );
  }

  const v = current.variance != null ? varianceLabel(current.variance) : null;

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <Attendance cashier={cashier} manager={manager} />
      {/* مؤقّت الوردية وكسبت كام */}
      {(() => {
        const elapsedH = Math.max(0, (now - new Date(current.openedAt).getTime()) / 3600000);
        const sec = Math.floor(elapsedH * 3600);
        const timer = `${Math.floor(sec / 3600)}:${String(Math.floor((sec % 3600) / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;
        return (
          <Card className="text-center">
            <p className="text-lg text-[var(--dim)]">الوردية شغالة من {dateTimeLabel(current.openedAt)}{current.openedBy ? ` · ${current.openedBy}` : ""}</p>
            <p className="num font-display my-1 text-6xl font-bold text-[var(--accent)]">{timer}</p>
            <p className="text-base text-[var(--dim)]">الأوفرتايم بعد ٩ ساعات بيتحسب تلقائيًا في المرتب.</p>
          </Card>
        );
      })()}
      {/* الرقم الأهم */}
      <Card className="text-center">
        <p className="text-lg text-[var(--dim)]">المفروض يكون في الدرج</p>
        <p className="num font-display mt-1 text-5xl font-bold text-[var(--accent)]">{egp(current.expectedCash)}</p>
        <p className="mt-2 text-base text-[var(--dim)]">
          بدأت بـ <span className="num">{egp(current.openingFloat)}</span> · بعت نقدي{" "}
          <span className="num">{egp(current.cashSales)}</span>
          {current.expenses > 0 && <> · مصروفات <span className="num">{egp(current.expenses)}</span></>}
          {current.cashIn > 0 && <> · إيداع <span className="num">{egp(current.cashIn)}</span></>}
        </p>
      </Card>

      {/* العدّ والعجز */}
      <Card>
        <h2 className="font-display mb-3 text-2xl font-bold">عدّ الدرج</h2>
        <Field label="عدّيت كام فعليًا؟ (جنيه)">
          <input
            {...FIELDS.countCash.countedCash}
            className={inputCls}
            inputMode="decimal"
            placeholder={current.countedCash != null ? String(current.countedCash) : "اكتب المبلغ"}
            value={countStr}
            onChange={(e) => setCountStr(e.target.value)}
          />
        </Field>
        <button
          type="button"
          className={`${btnGold} mt-3 min-h-16 w-full text-2xl`}
          disabled={count.isPending || countStr.trim() === ""}
          onClick={() => count.mutate()}
        >
          احسب العجز
        </button>
        {v && current.countedCash != null && (
          <div className="mt-4">
            <p className={`rounded-[var(--radius)] border-2 bg-[var(--bg-deep)] px-4 py-4 text-center font-display text-3xl font-bold ${v.tone === "bad" ? "border-[var(--danger)] text-[var(--danger)]" : "border-[var(--good)] text-[var(--good)]"}`}>
              {v.tone === "bad" ? "⚠ " : "✓ "}{v.text}
            </p>
            <p className="mt-2 text-center text-base text-[var(--dim)]">
              عدّيت <span className="num font-bold text-[var(--text)]">{egp(current.countedCash)}</span> والمفروض{" "}
              <span className="num font-bold text-[var(--text)]">{egp(current.expectedCash)}</span>
            </p>
          </div>
        )}
        {error && <div className="mt-3"><Notice text={error} tone="error" /></div>}
      </Card>

      <button
        type="button"
        className={`${btnGhost} min-h-16 w-full text-2xl font-extrabold`}
        onClick={() => {
          void openCashDrawer(cashier, "زر الدرج");
          setDrawerMsg("أمر فتح الدرج اتبعت ✓");
        }}
      >
        افتح الدرج <span className="num">F12</span>
      </button>
      {drawerMsg && <Notice text={drawerMsg} tone="success" />}
      <button type="button" className={`${btnGold} min-h-16 w-full text-2xl`} onClick={() => setEndOpen(true)}>
        نهاية الشيفت
      </button>

      <More>
        {/* مصروف / إيداع */}
        <Card>
          <h2 className="font-display mb-3 text-2xl font-bold">مصروف أو إيداع</h2>
          <div className="grid grid-cols-2 gap-2" role="group" aria-label="نوع الحركة">
            {([["expense", "مصروف خارج"], ["cash_in", "إيداع داخل"]] as const).map(([val, label]) => (
              <button
                key={val}
                type="button"
                aria-pressed={moveKind === val}
                onClick={() => setMoveKind(val)}
                className={`min-h-12 rounded-full border px-4 py-2 text-lg ${moveKind === val ? "border-[var(--accent)] bg-[var(--accent)] font-bold text-[var(--on-accent)]" : "border-[var(--border)]"}`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field label="المبلغ (جنيه)">
              <input {...FIELDS.addCashMovement.amount} className={inputCls} inputMode="decimal" placeholder="0" value={moveAmount} onChange={(e) => setMoveAmount(e.target.value)} />
            </Field>
            <Field label="ليه؟">
              <input {...FIELDS.addCashMovement.note} className={inputCls} placeholder="مثال: شراء حليب" value={moveNote} onChange={(e) => setMoveNote(e.target.value)} />
            </Field>
          </div>
          <button type="button" className={`${btnGold} mt-3 w-full`} disabled={move.isPending || !(Number(moveAmount) > 0)} onClick={() => move.mutate()}>
            سجّل
          </button>
          {current.movements.length > 0 && (
            <ul className="mt-3 divide-y divide-[var(--border)]">
              {current.movements.map((m) => (
                <li key={m.id} className="flex items-center justify-between py-2.5 text-base">
                  <span>
                    <span className={m.kind === "expense" ? "text-[var(--danger)]" : "text-[var(--good)]"}>{m.kind === "expense" ? "مصروف" : "إيداع"}</span>
                    {m.note && <span className="text-[var(--dim)]"> · {m.note}</span>}
                    <span className="text-[var(--dim)]"> · {timeLabel(m.createdAt)}</span>
                  </span>
                  <span className="num font-bold">{m.kind === "expense" ? "−" : "+"} {egp(m.amount)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {manager && history.length > 0 && (
          <Card>
            <p className="mb-2 text-lg font-bold">ورديات سابقة</p>
            <ul className="divide-y divide-[var(--border)]">
              {history.map((sh) => (
                <li key={sh.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-base">
                  <span>
                    {dateTimeLabel(sh.openedAt)}
                    {sh.openedBy && <span className="text-[var(--dim)]"> · فتحها {sh.openedBy}</span>}
                    {sh.closedBy && <span className="text-[var(--dim)]"> · قفلها {sh.closedBy}</span>}
                    <span className="block text-sm text-[var(--dim)]">مبيعات <span className="num">{egp(sh.sales)}</span> · <span className="num">{sh.ordersCount}</span> طلب</span>
                  </span>
                  {sh.countedCash != null && sh.variance != null ? (
                    <span className={`font-bold ${sh.variance < 0 ? "text-[var(--danger)]" : "text-[var(--good)]"}`}>{varianceLabel(sh.variance).text}</span>
                  ) : (
                    <span className="text-[var(--dim)]">ما اتعدّش</span>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        )}
      </More>

      {endOpen && (() => {
        const myEntry = attendanceQ.data?.entries.find((e) => e.staffName === cashier && !e.clockOut);
        const startMs = new Date(myEntry?.clockIn ?? current.openedAt).getTime();
        const hours = Math.max(0, (now - startMs) / 3600000);
        const overtime = Math.max(0, hours - 9);
        const me = payrollQ.data?.staff.find((x) => x.staffName === cashier);
        let lateMin = 0;
        if (me?.scheduledStart) {
          const [sh = 0, sm = 0] = me.scheduledStart.split(":").map(Number);
          const parts: Record<string, string> = {};
          for (const part of new Intl.DateTimeFormat("en-US", { timeZone: "Africa/Cairo", hour: "numeric", minute: "numeric", hourCycle: "h23" }).formatToParts(new Date(startMs))) parts[part.type] = part.value;
          lateMin = Math.max(0, Number(parts.hour) * 60 + Number(parts.minute) - (sh * 60 + sm));
        }
        const counted = countStr.trim() === "" ? current.countedCash : Number(countStr);
        const variance = counted == null ? null : Math.round((counted - current.expectedCash) * 100) / 100;
        const waste = (invQ.data?.movements ?? []).filter(
          (m) => m.kind === "waste" && new Date(m.createdAt).getTime() >= new Date(current.openedAt).getTime(),
        );
        const row = (label: string, value: string, bad = false) => (
          <p className="flex items-center justify-between py-1.5 text-lg">
            <span className="text-[var(--dim)]">{label}</span>
            <strong className={`num ${bad ? "text-[var(--danger)]" : ""}`}>{value}</strong>
          </p>
        );
        return (
          <Modal label="نهاية الشيفت" onClose={() => setEndOpen(false)}>
            <div className="divide-y divide-[var(--border)]">
              {row("ساعات الشغل", `${Math.round(hours * 100) / 100} ساعة`)}
              {row("أوفرتايم (بعد ٩ ساعات)", `${Math.round(overtime * 100) / 100} ساعة`)}
              {row("تأخير", lateMin > 0 ? `${lateMin} دقيقة` : "مفيش ✓", lateMin > 0)}
              {row("مبيعات الشيفت", `${egp(current.sales)} · ${current.ordersCount} طلب`)}
              {row("المفروض في الدرج", egp(current.expectedCash))}
            </div>
            <div className="mt-3">
              <Field label="عدّيت الدرج كام فعليًا؟ (جنيه)">
                <input
                  {...FIELDS.countCash.countedCash}
                  className={inputCls}
                  inputMode="decimal"
                  placeholder={current.countedCash != null ? String(current.countedCash) : "اكتب المبلغ المعدود"}
                  value={countStr}
                  onChange={(e) => setCountStr(e.target.value)}
                />
              </Field>
              {variance != null && (
                <p className={`mt-2 rounded-[var(--radius)] border-2 bg-[var(--bg-deep)] px-4 py-3 text-center font-display text-2xl font-bold ${variance < 0 ? "border-[var(--danger)] text-[var(--danger)]" : "border-[var(--good)] text-[var(--good)]"}`}>
                  {variance < 0 ? "⚠ " : "✓ "}{varianceLabel(variance).text}
                </p>
              )}
            </div>
            <div className="mt-3">
              <p className="text-lg font-bold">هالك الشيفت</p>
              {waste.length === 0 ? (
                <p className="text-base text-[var(--dim)]">مفيش هالك مسجل ✓</p>
              ) : (
                <ul className="text-base">
                  {waste.map((w) => (
                    <li key={w.id} className="flex justify-between py-1">
                      <span>{w.itemName}{w.note ? ` · ${w.note}` : ""}</span>
                      <span className="num font-bold text-[var(--danger)]">{w.qtyDelta}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="mt-3">
              <Field label="ملحوظة تسليم للوردية الجاية">
                <input {...FIELDS.closeShift.handoverNote} className={inputCls} placeholder="مثال: اللبن قرب يخلص" value={handover} onChange={(e) => setHandover(e.target.value)} />
              </Field>
            </div>
            <Checklist title="قائمة القفل" items={CLOSING_ITEMS} checks={closeChecks} setChecks={setCloseChecks} />
            {error && <div className="mt-3"><Notice text={error} tone="error" /></div>}
            {!confirmClose ? (
              <button type="button" className={`${btnGold} mt-4 min-h-16 w-full text-2xl`} onClick={() => setConfirmClose(true)}>
                تأكيد قفل الشيفت
              </button>
            ) : (
              <div className="mt-4 space-y-2">
                <p className="text-center text-lg">متأكد؟ القفل نهائي والساعات هتتسجل.</p>
                <button type="button" className={`${btnGold} min-h-16 w-full text-2xl`} disabled={close.isPending} onClick={() => close.mutate()}>
                  أيوه، اقفل الشيفت
                </button>
                <button type="button" className={`${btnGhost} w-full`} onClick={() => setConfirmClose(false)}>
                  تراجع
                </button>
              </div>
            )}
          </Modal>
        );
      })()}
    </div>
  );
}
