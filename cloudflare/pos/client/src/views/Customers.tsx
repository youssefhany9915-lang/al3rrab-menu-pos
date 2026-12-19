import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { dateTimeLabel, egp } from "../lib";
import { Card, Field, LoadError, Loading, Modal, Notice, SectionTitle, btnGhost, btnGold, inputCls } from "../components";

/** sms: link — opens the device's normal Messages app with numbers + text
 *  prefilled. Explicit tap only; nothing is sent automatically. Multiple
 *  recipients are comma-separated (iOS/Android both accept this in the
 *  Messages app, though very long lists may be truncated by the device /
 *  carrier — batches of ~20 are safest). */
function smsLink(phones: string[], text: string): string {
  const nums = phones.map((p) => p.replace(/[^0-9+]/g, "")).filter(Boolean);
  return `sms:${nums.join(",")}?&body=${encodeURIComponent(text)}`;
}

const digits = (s: string) =>
  s.replace(/[٠-٩]/g, (c) => String("٠١٢٣٤٥٦٧٨٩".indexOf(c))).replace(/[^0-9]/g, "");

/** Loyalty card customers: stamps (5 = 6th cup free by default), search by
 *  phone, select-all / individual selection for a group SMS, redeem, edit
 *  stamps, manual phone verification, manager settings. */
export function Customers({ actor = "", managerPin = "" }: { actor?: string; managerPin?: string }) {
  const queryClient = useQueryClient();
  const q = useQuery({ queryKey: ["customers"], queryFn: () => api.listCustomers({}), refetchInterval: 5000 });
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [msg, setMsg] = useState("أهلًا بيك في العرّاب ☕ عندنا عرض خاص ليك النهاردة، تعالى جرّبه!");
  const [openId, setOpenId] = useState<number | null>(null);
  const [editId, setEditId] = useState<number | null>(null);
  const [editStamps, setEditStamps] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [needed, setNeeded] = useState("");
  const [reward, setReward] = useState("");

  const invalidate = () => queryClient.invalidateQueries();
  const onErr = (e: unknown) => setError(e instanceof Error ? e.message : "حصلت مشكلة");
  const setOptIn = useMutation({
    mutationFn: async (a: { id: number; optIn: boolean }) => await api.setCustomerOptIn(a),
    onSuccess: invalidate, onError: onErr,
  });
  const redeem = useMutation({
    mutationFn: async (id: number) => await api.redeemLoyaltyReward({ id, actor }),
    onSuccess: (r) => { setNotice(`اتصرفت المكافأة: ${r.rewardText} ✓ باقي ${r.stamps} علامة`); invalidate(); },
    onError: onErr,
  });
  const adjust = useMutation({
    mutationFn: async (a: { id: number; stamps: number }) => await api.adjustLoyaltyStamps({ ...a, actor }),
    onSuccess: () => { setEditId(null); setNotice("اتعدلت العلامات ✓"); invalidate(); },
    onError: onErr,
  });
  const setVerified = useMutation({
    mutationFn: async (a: { id: number; verified: boolean }) => await api.setCustomerVerified({ ...a, actor }),
    onSuccess: invalidate, onError: onErr,
  });
  const bulkSms = useMutation({
    mutationFn: async () =>
      await api.sendBulkSms({
        customerIds: selectedCustomers.map((c) => c.id),
        text: msg.trim(),
        actor,
      }),
    onSuccess: (r) => {
      setNotice(
        `اتبعتت ${r.sent} رسالة ✓ التكلفة التقديرية ${r.costEstimate} جنيه${r.failed ? ` · فشل ${r.failed}` : ""}`,
      );
      invalidate();
    },
    onError: onErr,
  });
  const saveSettings = useMutation({
    mutationFn: async () =>
      await api.updateLoyaltySettings({
        stampsNeeded: Number(needed || q.data?.settings.stampsNeeded || 5),
        rewardText: reward.trim() || q.data?.settings.rewardText || "الكوب السادس مجاني",
        actor, managerPin,
      }),
    onSuccess: () => { setNotice("اتحفظت إعدادات الكارت ✓"); invalidate(); },
    onError: onErr,
  });

  const customers = q.data?.customers ?? [];
  const settings = q.data?.settings ?? { stampsNeeded: 5, rewardText: "الكوب السادس مجاني" };
  const filtered = useMemo(() => {
    const needle = digits(search);
    if (!needle && !search.trim()) return customers;
    return customers.filter(
      (c) => (needle && digits(c.phone).includes(needle)) || c.name.includes(search.trim()),
    );
  }, [customers, search]);
  // Only customers who agreed to offers can be messaged.
  const selectable = filtered.filter((c) => c.optInOffers);
  const selectedCustomers = customers.filter((c) => selected.has(c.id) && c.optInOffers);
  const allSelected = selectable.length > 0 && selectable.every((c) => selected.has(c.id));

  const toggle = (id: number) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  const toggleAll = () =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (allSelected) selectable.forEach((c) => next.delete(c.id));
      else selectable.forEach((c) => next.add(c.id));
      return next;
    });

  if (q.isPending) return <Loading />;
  if (q.error) return <LoadError message={String(q.error)} />;

  return (
    <Card>
      <SectionTitle ar="كارت اللويالتي والعملاء" />
      <p className="mb-3 text-base text-[var(--dim)]">
        كل طلب برقم تلفون متفعّل = علامة. كود تفعيل العميل الجديد بيظهر هنا جنب رقمه — قوله للعميل يدخله في المنيو. <strong className="num">{settings.stampsNeeded}</strong> علامات ={" "}
        {settings.rewardText}. وأول طلب من المنيو برقم متفعّل عليه خصم ٢٠٪ تلقائيًا.
      </p>
      {notice && <div className="mb-3"><Notice text={notice} tone="success" /></div>}
      {error && <div className="mb-3"><Notice text={error} tone="error" /></div>}

      <Field label="ابحث برقم التلفون أو الاسم">
        <input className={inputCls} inputMode="tel" placeholder="01xxxxxxxxx" value={search}
          onChange={(e) => setSearch(e.target.value)} />
      </Field>

      {customers.length === 0 ? (
        <p className="mt-3 text-lg text-[var(--dim)]">
          لسه مفيش عملاء — أول عميل يطلب من المنيو برقم تلفونه هيظهر هنا بعلاماته.
        </p>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button type="button" className={btnGold} onClick={toggleAll} disabled={selectable.length === 0}>
              {allSelected ? "إلغاء تحديد الكل" : `تحديد الكل (${selectable.length})`}
            </button>
            <span className="text-base text-[var(--dim)]">
              محدد: <strong className="num text-[var(--text)]">{selectedCustomers.length}</strong>
              {" "}(الرسائل للموافقين على العروض بس)
            </span>
          </div>

          <ul className="divide-y divide-[var(--border)]">
            {filtered.map((c) => (
              <li key={c.id} className="py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <input type="checkbox" aria-label={`تحديد ${c.name || c.phone}`}
                    className="h-7 w-7 shrink-0" checked={selected.has(c.id)}
                    disabled={!c.optInOffers} onChange={() => toggle(c.id)} />
                  <span className="flex-1 text-lg font-bold">
                    {c.name || "عميل"} <span className="num text-base font-normal text-[var(--dim)]">{c.phone}</span>
                    {c.phoneVerified
                      ? <span className="mr-2 rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-sm font-bold text-[var(--good)]">متفعّل ✓</span>
                      : <span className="mr-2 rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-sm font-bold text-[var(--danger)]">مش متفعّل</span>}
                  </span>
                  <span className="num rounded-full border border-[var(--accent)] px-3 py-1 font-bold text-[var(--accent)]">
                    ☕ {c.stamps} / {settings.stampsNeeded}
                  </span>
                  {c.verifyCode && (
                    <span className="rounded-full bg-[#f5c542] px-3 py-1 text-lg font-black text-black">
                      كود التفعيل: <span className="num">{c.verifyCode}</span> — قوله للعميل
                    </span>
                  )}
                  {c.rewardReady && (
                    <span className="rounded-full bg-[var(--accent)] px-3 py-1 font-bold text-[var(--on-accent)]">
                      {settings.rewardText} 🎉
                    </span>
                  )}
                  <span className="text-base text-[var(--dim)]">
                    <span className="num">{c.ordersCount}</span> طلب · <span className="num">{egp(c.totalSpent)}</span>
                    {c.rewardsRedeemed > 0 && <> · صرف <span className="num">{c.rewardsRedeemed}</span> مكافأة</>}
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {c.rewardReady && (
                    <button type="button" className={btnGold} disabled={redeem.isPending}
                      onClick={() => { setError(""); redeem.mutate(c.id); }}>
                      اصرف المكافأة
                    </button>
                  )}
                  <button type="button" className={btnGhost}
                    onClick={() => { setEditId(c.id); setEditStamps(String(c.stamps)); }}>
                    تعديل العلامات
                  </button>
                  {!c.phoneVerified && (
                    <button type="button" className={btnGhost} disabled={setVerified.isPending}
                      onClick={() => setVerified.mutate({ id: c.id, verified: true })}>
                      تفعيل الرقم يدويًا
                    </button>
                  )}
                  <button type="button" className={btnGhost} disabled={setOptIn.isPending}
                    onClick={() => setOptIn.mutate({ id: c.id, optIn: !c.optInOffers })}>
                    {c.optInOffers ? "موافق على العروض ✓" : "مش موافق على العروض"}
                  </button>
                  {c.optInOffers && (
                    <a className={btnGhost} href={smsLink([c.phone], msg)}>ابعت SMS</a>
                  )}
                  <button type="button" className={btnGhost} onClick={() => setOpenId(openId === c.id ? null : c.id)}>
                    سجل الطلبات
                  </button>
                </div>
                {editId === c.id && (
                  <div className="mt-2 flex flex-wrap items-end gap-2">
                    <Field label="عدد العلامات (0 = تصفير)">
                      <input className={inputCls} inputMode="numeric" value={editStamps}
                        onChange={(e) => setEditStamps(e.target.value.replace(/[^0-9]/g, ""))} />
                    </Field>
                    <button type="button" className={btnGold} disabled={adjust.isPending || editStamps === ""}
                      onClick={() => adjust.mutate({ id: c.id, stamps: Number(editStamps) })}>
                      حفظ
                    </button>
                    <button type="button" className={btnGhost} onClick={() => setEditId(null)}>إلغاء</button>
                  </div>
                )}
                {openId === c.id && (
                  <ul className="mt-2 space-y-1 text-base text-[var(--dim)]">
                    {c.history.length === 0 && <li>لا طلبات مدفوعة بعد.</li>}
                    {c.history.map((h) => (
                      <li key={h.id}>
                        {dateTimeLabel(h.createdAt)} · {h.items} ·{" "}
                        <span className="num font-bold text-[var(--text)]">{egp(h.total)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
          {filtered.length === 0 && <p className="py-3 text-lg text-[var(--dim)]">مفيش عميل بالرقم ده.</p>}

          <div className="mt-4 border-t border-[var(--border)] pt-4">
            <SectionTitle ar="رسالة SMS للمحددين" />
            <Field label="نص الرسالة (قابل للتعديل)">
              <textarea aria-label="نص الرسالة" className={inputCls} rows={3} value={msg}
                onChange={(e) => setMsg(e.target.value)} />
            </Field>
            {(() => {
              const unicode = /[^\x00-\x7F]/.test(msg);
              const segments = Math.max(
                1,
                Math.ceil(msg.length / (unicode ? (msg.length <= 70 ? 70 : 67) : msg.length <= 160 ? 160 : 153)),
              );
              const per = q.data?.smsCostPerMessage ?? 0.3;
              const cost = Math.round(selectedCustomers.length * segments * per * 100) / 100;
              const configured = !!q.data?.smsConfigured;
              return (
                <>
                  <p className="mt-2 text-base text-[var(--dim)]">
                    المحددين: <strong className="num">{selectedCustomers.length}</strong> عميل · الرسالة{" "}
                    <strong className="num">{segments}</strong> جزء · التكلفة التقديرية عبر الخدمة المدفوعة:{" "}
                    <strong className="num">{cost}</strong> جنيه (
                    <span className="num">{per}</span> جنيه للجزء)
                  </p>
                  {!configured && (
                    <p className="mt-1 text-base font-bold text-[var(--danger)]">
                      خدمة SMS المدفوعة لسه مش مربوطة — أول ما يتحط مفتاح المزود في إعدادات السيرفر الزرار هيشتغل.
                      لحد وقتها استخدم الإرسال المجاني من جهازك تحت.
                    </p>
                  )}
                  <button
                    type="button"
                    className={`${btnGold} mt-3 w-full`}
                    disabled={!configured || bulkSms.isPending || selectedCustomers.length === 0 || !msg.trim()}
                    onClick={() => {
                      setError("");
                      if (
                        window.confirm(
                          `هتبعت رسالة لـ${selectedCustomers.length} عميل بتكلفة تقديرية ${cost} جنيه. متأكد؟`,
                        )
                      )
                        bulkSms.mutate();
                    }}
                  >
                    {bulkSms.isPending
                      ? "جارٍ الإرسال…"
                      : `ابعت جماعي عبر خدمة SMS (مدفوع) لـ${selectedCustomers.length} عميل`}
                  </button>
                </>
              );
            })()}
            <p className="mt-3 text-base text-[var(--dim)]">
              البديل المجاني: الزرار اللي تحت بيفتح تطبيق الرسايل العادية على جهازك بالأرقام والنص جاهزين،
              وإنت تدوس إرسال بنفسك. لو المحددين كتير، الأأمن تبعت على دفعات حوالي ٢٠ رقم.
            </p>
            <a className={`${btnGhost} mt-2 w-full text-center ${selectedCustomers.length === 0 || !msg.trim() ? "pointer-events-none opacity-50" : ""}`}
              href={smsLink(selectedCustomers.map((c) => c.phone), msg)}
              aria-disabled={selectedCustomers.length === 0 || !msg.trim()}>
              ابعت مجانًا من جهازي لـ<span className="num">{selectedCustomers.length}</span> عميل محدد
            </a>
          </div>
        </>
      )}

      {managerPin && (
        <div className="mt-4 border-t border-[var(--border)] pt-4">
          <SectionTitle ar="إعدادات الكارت (المدير)" />
          <div className="flex flex-wrap items-end gap-2">
            <Field label="علامات لاكتمال الكارت">
              <input className={inputCls} inputMode="numeric" placeholder={String(settings.stampsNeeded)}
                value={needed} onChange={(e) => setNeeded(e.target.value.replace(/[^0-9]/g, ""))} />
            </Field>
            <Field label="المكافأة">
              <input className={inputCls} placeholder={settings.rewardText} value={reward}
                onChange={(e) => setReward(e.target.value)} />
            </Field>
            <button type="button" className={btnGold} disabled={saveSettings.isPending}
              onClick={() => { setError(""); saveSettings.mutate(); }}>
              حفظ الإعدادات
            </button>
          </div>
        </div>
      )}
    </Card>
  );
}
