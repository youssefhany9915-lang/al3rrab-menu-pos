import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { dateTimeLabel } from "../lib";
import { Card, Notice, btnGhost, btnGold } from "../components";

function elapsedLabel(fromIso: string, now: number): string {
  const sec = Math.max(0, Math.floor((now - new Date(fromIso).getTime()) / 1000));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/** Clock in/out with a live timer, hours today/week, and overtime. */
export function Attendance({ cashier, manager = true }: { cashier: string; manager?: boolean }) {
  const queryClient = useQueryClient();
  const q = useQuery({ queryKey: ["attendance"], queryFn: () => api.getAttendance({}), refetchInterval: 30000 });
  const [now, setNow] = useState(Date.now());
  const [error, setError] = useState("");
  const mine = q.data?.entries.find((e) => e.staffName === cashier && !e.clockOut);

  useEffect(() => {
    if (!mine) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [mine]);

  const invalidate = () => queryClient.invalidateQueries();
  const clockIn = useMutation({
    mutationFn: async () => await api.clockIn({ staffName: cashier }),
    onSuccess: () => { setError(""); invalidate(); },
    onError: (e) => setError(e instanceof Error ? e.message : "تعذّر تسجيل الحضور"),
  });
  const clockOut = useMutation({
    mutationFn: async () => await api.clockOut({ staffName: cashier }),
    onSuccess: () => { setError(""); invalidate(); },
    onError: (e) => setError(e instanceof Error ? e.message : "تعذّر تسجيل الانصراف"),
  });

  const exportCsv = () => {
    const rows = q.data?.entries ?? [];
    const csv = [
      "staff,clock_in,clock_out,hours,overtime",
      ...rows.map((e) => `${e.staffName},${e.clockIn},${e.clockOut ?? ""},${e.hours},${e.overtime}`),
    ].join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "al3rrab-attendance.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Card>
      <h2 className="font-display mb-3 text-2xl font-bold">الحضور والانصراف</h2>
      {mine ? (
        <div className="text-center">
          <p className="text-lg text-[var(--dim)]">{cashier} شغال من {dateTimeLabel(mine.clockIn)}</p>
          <p className="num font-display my-1 text-6xl font-bold text-[var(--accent)]">{elapsedLabel(mine.clockIn, now)}</p>
          <button type="button" className={`${btnGold} min-h-16 w-full text-2xl`} disabled={clockOut.isPending} onClick={() => clockOut.mutate()}>
            تسجيل انصراف
          </button>
        </div>
      ) : (
        <button type="button" className={`${btnGold} min-h-16 w-full text-2xl`} disabled={clockIn.isPending || !cashier} onClick={() => clockIn.mutate()}>
          تسجيل حضور — {cashier}
        </button>
      )}
      {error && <div className="mt-3"><Notice text={error} tone="error" /></div>}

      {manager && q.data && q.data.totals.length > 0 && (
        <ul className="mt-4 divide-y divide-[var(--border)]">
          {q.data.totals.map((t) => (
            <li key={t.staffName} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-base">
              <strong>{t.staffName}</strong>
              <span>
                النهاردة <span className="num font-bold">{t.todayHours}</span> ساعة · الأسبوع{" "}
                <span className="num font-bold">{t.weekHours}</span> ساعة
                {t.weekOvertime > 0 && (
                  <span className="font-bold text-[var(--accent)]"> · أوفرتايم <span className="num">{t.weekOvertime}</span></span>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}

      {manager && q.data && q.data.entries.length > 0 && (
        <>
          <ul className="mt-2 max-h-64 divide-y divide-[var(--border)] overflow-y-auto">
            {q.data.entries.slice(0, 30).map((e) => (
              <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-base">
                <span>
                  <strong>{e.staffName}</strong>{" "}
                  <span className="text-[var(--dim)]">
                    {dateTimeLabel(e.clockIn)} ← {e.clockOut ? dateTimeLabel(e.clockOut) : "لسه شغال"}
                  </span>
                </span>
                <span className="num font-bold">
                  {e.hours} ساعة{e.overtime > 0 ? ` (أوفرتايم ${e.overtime})` : ""}
                </span>
              </li>
            ))}
          </ul>
          <button type="button" className={`${btnGhost} mt-3 w-full`} onClick={exportCsv}>
            تصدير الحضور CSV
          </button>
        </>
      )}
    </Card>
  );
}
