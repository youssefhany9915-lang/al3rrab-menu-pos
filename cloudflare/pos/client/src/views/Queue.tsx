import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiResponse } from "../api";
import { PAYMENT_LABELS, egp, timeLabel } from "../lib";
import { Card, LoadError, Loading, Notice, btnGhost, btnGold } from "../components";
import { useState } from "react";

type QueueOrder = ApiResponse<typeof api, "getQueue">["orders"][number];

export function useQueue() {
  return useQuery({
    queryKey: ["queue"],
    queryFn: () => api.getQueue({}),
    refetchInterval: 10000,
  });
}

function PaymentBadge({ order }: { order: QueueOrder }) {
  const paid = order.paymentStatus === "paid";
  return (
    <span
      className={`rounded-full border px-3 py-1 text-sm font-bold ${
        paid ? "border-[var(--good)] text-[var(--good)]" : "border-[var(--danger)] text-[var(--danger)]"
      }`}
    >
      {paid ? "دفع ✓" : `لسه ما دفعش · ${PAYMENT_LABELS[order.paymentMethod] ?? order.paymentMethod}`}
    </span>
  );
}

/** Cashier queue: new self-orders first, then preparing, then ready. */
export function Queue({ actor = "" }: { actor?: string }) {
  const queryClient = useQueryClient();
  const q = useQueue();
  const [error, setError] = useState("");
  const invalidate = () => queryClient.invalidateQueries();
  const prep = useMutation({
    mutationFn: async (args: { id: number; prepStatus: "preparing" | "ready" | "done" }) =>
      await api.setPrepStatus(args),
    onSuccess: () => { setError(""); invalidate(); },
    onError: (e) => setError(e instanceof Error ? e.message : "تعذّر التحديث"),
  });
  const pay = useMutation({
    mutationFn: async (args: { id: number; paid: boolean }) => await api.setPaymentStatus({ ...args, actor }),
    onSuccess: () => { setError(""); invalidate(); },
    onError: (e) => setError(e instanceof Error ? e.message : "تعذّر تأكيد الدفع"),
  });

  if (q.isPending) return <Loading />;
  if (q.error) return <LoadError message={String(q.error)} />;
  const orders = q.data.orders;

  if (orders.length === 0) {
    return (
      <Card className="mx-auto max-w-md py-10 text-center">
        <p className="text-2xl font-bold">مفيش طلبات دلوقتي ✓</p>
        <p className="mt-1 text-lg text-[var(--dim)]">طلبات العملاء هتظهر هنا أول ما توصل.</p>
      </Card>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-3">
      {error && <Notice text={error} tone="error" />}
      {orders.map((o) => (
        <Card key={o.id} className={o.prepStatus === "new" ? "border-2 border-[var(--accent)]" : o.prepStatus === "ready" ? "border-2 border-[var(--good)]" : ""}>
          <div className="flex flex-wrap items-center gap-3">
            <span className="num font-display flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-3xl font-bold text-[var(--on-accent)]">
              {o.number}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-lg font-bold">
                {o.source === "self" ? `طلب عميل${o.customerName ? ` · ${o.customerName}` : ""}` : "طلب كاونتر"}
                <span className="mr-2 text-base font-normal text-[var(--dim)]">{timeLabel(o.createdAt)}</span>
              </p>
              <p className="text-base text-[var(--dim)]">{o.lines.map((l) => `${l.nameAr} × ${l.qty}`).join(" · ")}</p>
              {o.note && (
                <p className="mt-1 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xl font-bold text-[var(--on-accent)]">⚠ {o.note}</p>
              )}
              <p className="mt-1 flex flex-wrap items-center gap-2">
                <span className="num text-lg font-bold">{egp(o.total)}</span>
                <PaymentBadge order={o} />
                <span className="text-base font-bold text-[var(--accent)]">
                  {o.prepStatus === "new" ? "جديد" : o.prepStatus === "preparing" ? "بيتحضّر" : "جاهز للاستلام"}
                </span>
              </p>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {o.paymentStatus !== "paid" && (
              <button type="button" className={`${btnGold} flex-1`} disabled={pay.isPending} onClick={() => pay.mutate({ id: o.id, paid: true })}>
                اتدفع ✓ ({PAYMENT_LABELS[o.paymentMethod] ?? o.paymentMethod})
              </button>
            )}
            {o.prepStatus === "new" && (
              <button type="button" className={`${btnGold} flex-1`} disabled={prep.isPending} onClick={() => prep.mutate({ id: o.id, prepStatus: "preparing" })}>
                ابدأ التحضير
              </button>
            )}
            {o.prepStatus === "preparing" && (
              <button type="button" className={`${btnGold} flex-1`} disabled={prep.isPending} onClick={() => prep.mutate({ id: o.id, prepStatus: "ready" })}>
                جاهز للاستلام ✓
              </button>
            )}
            {o.prepStatus === "ready" && (
              <button type="button" className={`${btnGold} flex-1`} disabled={prep.isPending} onClick={() => prep.mutate({ id: o.id, prepStatus: "done" })}>
                العميل استلم
              </button>
            )}
            {o.paymentStatus === "paid" && o.source === "self" && (
              <button type="button" className={btnGhost} disabled={pay.isPending} onClick={() => pay.mutate({ id: o.id, paid: false })}>
                إلغاء الدفع
              </button>
            )}
          </div>
        </Card>
      ))}
    </div>
  );
}

/** Big-number pickup display: preparing vs ready. Tap a number to move it. */
export function PickupDisplay() {
  const queryClient = useQueryClient();
  const q = useQueue();
  const [ratingFor, setRatingFor] = useState<{ id: number; number: number } | null>(null);
  const rate = useMutation({
    mutationFn: async (args: { id: number; rating: number }) => await api.setRating(args),
    onSuccess: () => { setRatingFor(null); queryClient.invalidateQueries(); },
  });
  const prep = useMutation({
    mutationFn: async (args: { id: number; prepStatus: "ready" | "done" }) => await api.setPrepStatus(args),
    onSuccess: () => queryClient.invalidateQueries(),
  });

  if (q.isPending) return <Loading />;
  if (q.error) return <LoadError message={String(q.error)} />;
  const preparing = q.data.orders.filter((o) => o.prepStatus === "new" || o.prepStatus === "preparing");
  const ready = q.data.orders.filter((o) => o.prepStatus === "ready");

  const column = (title: string, list: QueueOrder[], next: "ready" | "done", readyCol: boolean) => (
    <section className={`rounded-[var(--radius)] border-2 p-4 ${readyCol ? "border-[var(--good)] bg-[var(--surface-2)]" : "border-[var(--border)] bg-[var(--surface)]"}`}>
      <h2 className={`font-display mb-4 text-center text-3xl font-bold ${readyCol ? "text-[var(--good)]" : "text-[var(--dim)]"}`}>
        {title}
      </h2>
      {list.length === 0 ? (
        <p className="py-8 text-center text-xl text-[var(--dim)]">—</p>
      ) : (
        <div className="flex flex-wrap justify-center gap-3">
          {list.map((o) => (
            <button
              key={o.id}
              type="button"
              aria-label={`طلب ${o.number}${readyCol ? " — دوس عند الاستلام" : " — دوس لما يجهز"}`}
              disabled={prep.isPending}
              onClick={() => {
                prep.mutate({ id: o.id, prepStatus: next });
                if (next === "done") setRatingFor({ id: o.id, number: o.number });
              }}
              className={`num font-display flex min-h-28 w-32 flex-col items-center justify-center rounded-2xl px-2 py-2 text-6xl font-bold ${
                readyCol ? "bg-[var(--good)] text-white" : "border-2 border-[var(--accent)] text-[var(--accent)]"
              }`}
            >
              {o.number}
              {o.note && <span className="mt-1 text-base font-bold">{o.note}</span>}
            </button>
          ))}
        </div>
      )}
    </section>
  );

  return (
    <div>
      <div className="grid gap-4 md:grid-cols-2">
        {column("بيتحضّر", preparing, "ready", false)}
        {column("جاهز للاستلام ✓", ready, "done", true)}
      </div>
      <p className="mt-3 text-center text-base text-[var(--dim)]">دوس على الرقم عشان تنقله للخطوة اللي بعدها.</p>
      {ratingFor != null && (
        <div className="mx-auto mt-4 max-w-md rounded-[var(--radius)] border-2 border-[var(--accent)] bg-[var(--surface)] p-4 text-center">
          <p className="text-2xl font-bold">طلب {ratingFor.number} — قيّم تجربتك ⭐</p>
          <div className="mt-3 flex justify-center gap-2" role="group" aria-label="تقييم بالنجوم">
            {[1, 2, 3, 4, 5].map((star) => (
              <button
                key={star}
                type="button"
                aria-label={`${star} نجوم`}
                disabled={rate.isPending}
                onClick={() => rate.mutate({ id: ratingFor.id, rating: star })}
                className="flex h-16 w-16 items-center justify-center rounded-full border border-[var(--accent)] text-3xl"
              >
                ⭐
              </button>
            ))}
          </div>
          <button type="button" className="mt-3 min-h-12 px-4 text-lg text-[var(--dim)] underline" onClick={() => setRatingFor(null)}>
            تخطي
          </button>
        </div>
      )}
    </div>
  );
}
