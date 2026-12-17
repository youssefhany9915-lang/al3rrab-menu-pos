import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { dateTimeLabel, egp } from "../lib";
import { Card, Field, LoadError, Loading, Modal, Notice, SectionTitle, btnGhost, btnGold, inputCls } from "../components";

function waLink(phone: string, text: string): string {
  let digits = phone.replace(/[^0-9]/g, "");
  if (digits.startsWith("0")) digits = `20${digits.slice(1)}`;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

/** Saved customers, points, history, and opt-in WhatsApp offers (manual tap per send). */
export function Customers() {
  const queryClient = useQueryClient();
  const q = useQuery({ queryKey: ["customers"], queryFn: () => api.listCustomers({}) });
  const [offer, setOffer] = useState("أهلًا بيك في العرّاب ☕ عندنا عرض خاص ليك النهاردة، تعالى جرّبه!");
  const [confirmBatch, setConfirmBatch] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);
  const setOptIn = useMutation({
    mutationFn: async (args: { id: number; optIn: boolean }) => await api.setCustomerOptIn(args),
    onSuccess: () => queryClient.invalidateQueries(),
  });

  if (q.isPending) return <Loading />;
  if (q.error) return <LoadError message={String(q.error)} />;
  const customers = q.data.customers;
  const optedIn = customers.filter((c) => c.optInOffers);

  return (
    <Card>
      <SectionTitle ar="العملاء والنقاط" />
      {customers.length === 0 ? (
        <p className="text-lg text-[var(--dim)]">
          لسه مفيش عملاء محفوظين — اكتب موبايل العميل عند البيع وهيتحفظ هنا بنقاطه (نقطة لكل ١٠ جنيه).
        </p>
      ) : (
        <>
          <ul className="divide-y divide-[var(--border)]">
            {customers.map((c) => (
              <li key={c.id} className="py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="flex-1 text-lg font-bold">
                    {c.name || "عميل"} <span className="num text-base font-normal text-[var(--dim)]">{c.phone}</span>
                  </span>
                  <span className="num rounded-full border border-[var(--accent)] px-3 py-1 font-bold text-[var(--accent)]">
                    {c.points} نقطة
                  </span>
                  <span className="text-base text-[var(--dim)]">
                    <span className="num">{c.ordersCount}</span> طلب · <span className="num">{egp(c.totalSpent)}</span>
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" className={btnGhost} onClick={() => setOpenId(openId === c.id ? null : c.id)}>
                    سجل الطلبات
                  </button>
                  <button
                    type="button"
                    className={btnGhost}
                    disabled={setOptIn.isPending}
                    onClick={() => setOptIn.mutate({ id: c.id, optIn: !c.optInOffers })}
                  >
                    {c.optInOffers ? "موافق على العروض ✓" : "مش موافق على العروض"}
                  </button>
                  {c.optInOffers && (
                    <a className={btnGold} href={waLink(c.phone, offer)} target="_blank" rel="noreferrer">
                      ابعت عرض واتساب
                    </a>
                  )}
                </div>
                {openId === c.id && (
                  <ul className="mt-2 space-y-1 text-base text-[var(--dim)]">
                    {c.history.length === 0 && <li>لا طلبات مدفوعة بعد.</li>}
                    {c.history.map((h) => (
                      <li key={h.id}>
                        {dateTimeLabel(h.createdAt)} · {h.items} · <span className="num font-bold text-[var(--text)]">{egp(h.total)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>

          <div className="mt-4 border-t border-[var(--border)] pt-4">
            <SectionTitle ar="إرسال عرض واتساب" />
            <Field label="نص العرض (قابل للتعديل)">
              <textarea
                aria-label="نص العرض"
                className={inputCls}
                rows={3}
                value={offer}
                onChange={(e) => setOffer(e.target.value)}
              />
            </Field>
            <p className="mt-2 text-base text-[var(--dim)]">
              هيوصل بس للعملاء الموافقين (<span className="num font-bold text-[var(--text)]">{optedIn.length}</span>)،
              وكل رسالة بتتبعت بدوسة منك — مفيش إرسال تلقائي.
            </p>
            <button
              type="button"
              className={`${btnGold} mt-3 w-full`}
              disabled={optedIn.length === 0 || !offer.trim()}
              onClick={() => setConfirmBatch(true)}
            >
              جهّز رسائل العرض للموافقين
            </button>
          </div>
        </>
      )}

      {confirmBatch && (
        <Modal label="تأكيد إرسال العرض" onClose={() => setConfirmBatch(false)}>
          <Notice text={`هتجهّز ${optedIn.length} رسالة واتساب. دوس على كل عميل عشان تفتح رسالته وتبعتها بنفسك.`} />
          <div className="mt-3 space-y-2">
            {optedIn.map((c) => (
              <a key={c.id} className={`${btnGhost} w-full justify-start`} href={waLink(c.phone, offer)} target="_blank" rel="noreferrer">
                واتساب {c.name || c.phone} · <span className="num">{c.phone}</span>
              </a>
            ))}
          </div>
          <button type="button" className={`${btnGold} mt-4 w-full`} onClick={() => setConfirmBatch(false)}>
            تمام
          </button>
        </Modal>
      )}
    </Card>
  );
}
