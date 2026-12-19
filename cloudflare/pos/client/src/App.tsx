import { useEffect, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  BarChart3,
  Bell,
  Calculator,
  ClipboardList,
  Delete,
  LogOut,
  Package,
  Users,
  Wallet,
} from "lucide-react";
import { SafeAreaTopScrim } from "./shims";
import { actionFields } from "./shims";
import type { Actions } from "../../server/src/actions";
import { api } from "./api";
import { ROLE_LABELS, egp, type StaffRole } from "./lib";
import { Field, Modal, Notice, btnGhost, btnGold, inputCls } from "./components";
import { Pos, type PosMode } from "./views/Pos";
import { Drawer } from "./views/Drawer";
import { Inventory } from "./views/Inventory";
import { Reports } from "./views/Reports";
import { Staff } from "./views/Staff";
import { openCashDrawer } from "./drawer";

const FIELDS = actionFields<typeof Actions>();

type Tab = "pos" | "drawer" | "inventory" | "reports" | "staff";
type Session = { name: string; role: StaffRole; pin: string };

const SESSION_KEY = "al3rrab-cashier-session-v2";

// Storage can throw outright in sandboxed iframes / in-app webviews
// (blocked cookies & site data). Never let that blank the till: fall back
// to in-memory values so the app always opens and works for the session.
const memoryStore = new Map<string, string>();

function storeGet(key: string): string | null {
  try {
    return sessionStorage.getItem(key) ?? memoryStore.get(key) ?? null;
  } catch {
    return memoryStore.get(key) ?? null;
  }
}

function storeSet(key: string, value: string) {
  memoryStore.set(key, value);
  try {
    sessionStorage.setItem(key, value);
  } catch {
    // in-memory copy above keeps the session working
  }
}

function storeRemove(key: string) {
  memoryStore.delete(key);
  try {
    sessionStorage.removeItem(key);
  } catch {
    // already removed from memory
  }
}

function loadSession(): Session | null {
  try {
    const raw = storeGet(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Session & { role: string };
    if (!parsed.name || !parsed.pin) return null;
    // Legacy barista sessions merge into the cashier role.
    return { ...parsed, role: parsed.role === "manager" ? "manager" : "cashier" };
  } catch {
    return null;
  }
}

/** First run ever: no staff accounts exist yet, so create the manager. */
function FirstSetup({ onDone }: { onDone: (s: Session) => void }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const create = useMutation({
    mutationFn: async () =>
      await api.saveStaff({ id: null, name: name.trim(), pin, role: "manager", active: true, actor: "", managerPin: "" }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["staff-status"] });
      onDone({ name: name.trim(), role: "manager", pin });
    },
    onError: (e) => setError(e instanceof Error ? e.message : "تعذّر الإنشاء"),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 2) {
      setError("اكتب اسم المدير");
      return;
    }
    if (!/^\d{4}$/.test(pin)) {
      setError("الرمز لازم ٤ أرقام بالظبط");
      return;
    }
    setError("");
    create.mutate();
  };
  return (
    <div className="w-full max-w-sm rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-sm">
      <p className="text-center text-4xl font-extrabold text-[var(--accent)]">العرّاب</p>
      <p className="mt-2 text-center text-lg text-[var(--dim)]">
        أول مرة تفتح النظام: اعمل حساب المدير برمزك الخاص، وبعدين من جوه هتعمل رمز لكل واحد في الفريق.
      </p>
      <form onSubmit={submit} className="mt-5 space-y-3">
        <Field label="اسم المدير">
          <input {...FIELDS.saveStaff.name} className={inputCls} autoFocus placeholder="مثال: يوسف" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="رمز الدخول (٤ أرقام) — احفظه، ده مفتاحك">
          <input
            className={`${inputCls} num text-center text-3xl tracking-[0.5em]`}
            inputMode="numeric"
            placeholder="••••"
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
          />
        </Field>
        {error && <Notice text={error} tone="error" />}
        <button type="submit" className={`${btnGold} min-h-16 w-full text-2xl`} disabled={create.isPending}>
          {create.isPending ? "جارٍ الإنشاء…" : "إنشاء ودخول"}
        </button>
      </form>
    </div>
  );
}

/** The start screen: a big numeric pad. Type your own 4-digit code and
 *  you're straight into your role's screens — nothing else to pick. */
function PinPad({ onUnlock }: { onUnlock: (s: Session) => void }) {
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const login = useMutation({
    mutationFn: async (p: string) => await api.loginWithPin({ pin: p }),
    onSuccess: (res, p) => onUnlock({ name: res.name, role: res.role, pin: p }),
    onError: (e) => {
      setError(e instanceof Error ? e.message : "الرمز غير صحيح");
      setPin("");
    },
  });

  const press = (d: string) => {
    if (login.isPending) return;
    setError("");
    setPin((prev) => {
      const next = (prev + d).slice(0, 4);
      if (next.length === 4) login.mutate(next);
      return next;
    });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === "Backspace") setPin((p) => p.slice(0, -1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // press closes over the current mutation state; re-registering on
    // isPending change keeps the physical keyboard working on the till PC.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [login.isPending]);

  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];
  return (
    <div className="w-full max-w-sm rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-sm">
      <p className="text-center text-4xl font-extrabold text-[var(--accent)]">العرّاب</p>
      <p className="mt-2 text-center text-xl font-bold">اكتب رمزك</p>
      <div className="mt-4 flex items-center justify-center gap-3" aria-hidden="true" dir="ltr">
        {[0, 1, 2, 3].map((i) => (
          <span
            key={i}
            className={`h-5 w-5 rounded-full border-2 ${
              pin.length > i ? "border-[var(--accent)] bg-[var(--accent)]" : "border-[var(--border)] bg-transparent"
            }`}
          />
        ))}
      </div>
      <p className="sr-only" role="status">
        {pin.length} من ٤ أرقام
      </p>
      {error ? (
        <div className="mt-4">
          <Notice text={error} tone="error" />
        </div>
      ) : (
        <p className="mt-4 text-center text-base text-[var(--dim)]">
          {login.isPending ? "جارٍ الفتح…" : "كل واحد له رمز وصلاحياته"}
        </p>
      )}
      <div className="mt-4 grid grid-cols-3 gap-2" dir="ltr">
        {keys.map((k) => (
          <button
            key={k}
            type="button"
            aria-label={`رقم ${k}`}
            onClick={() => press(k)}
            className="num min-h-16 rounded-2xl border border-[var(--border)] bg-[var(--surface)] text-3xl font-extrabold active:bg-[var(--surface-2)]"
          >
            {k}
          </button>
        ))}
        <button
          type="button"
          aria-label="مسح الكل"
          onClick={() => setPin("")}
          className="min-h-16 rounded-2xl border border-[var(--border)] bg-[var(--surface)] text-lg font-bold text-[var(--dim)]"
        >
          مسح
        </button>
        <button
          type="button"
          aria-label="رقم 0"
          onClick={() => press("0")}
          className="num min-h-16 rounded-2xl border border-[var(--border)] bg-[var(--surface)] text-3xl font-extrabold active:bg-[var(--surface-2)]"
        >
          0
        </button>
        <button
          type="button"
          aria-label="حذف آخر رقم"
          onClick={() => setPin((p) => p.slice(0, -1))}
          className="flex min-h-16 items-center justify-center rounded-2xl border border-[var(--border)] bg-[var(--surface)] text-[var(--dim)]"
        >
          <Delete size={28} />
        </button>
      </div>
    </div>
  );
}

function StartScreen({ onUnlock }: { onUnlock: (s: Session) => void }) {
  const staffQ = useQuery({ queryKey: ["staff-status"], queryFn: () => api.getStaffStatus({}) });
  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--bg)] px-4 py-10">
      {staffQ.isPending ? (
        <p className="text-xl text-[var(--dim)]">جارٍ التحميل…</p>
      ) : staffQ.error ? (
        <div className="w-full max-w-sm rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center">
          <p className="text-xl font-bold text-[var(--danger)]">تعذّر الاتصال بالنظام</p>
          <button type="button" className={`${btnGold} mt-4 w-full`} onClick={() => staffQ.refetch()}>
            حاول تاني
          </button>
        </div>
      ) : (staffQ.data?.count ?? 0) === 0 ? (
        <FirstSetup onDone={onUnlock} />
      ) : (
        <PinPad onUnlock={onUnlock} />
      )}
    </div>
  );
}

const ALL_TABS: { key: Tab; ar: string; Icon: typeof Calculator; roles: StaffRole[] }[] = [
  { key: "pos", ar: "بيع", Icon: Calculator, roles: ["manager", "cashier"] },
  { key: "drawer", ar: "الدرج", Icon: Wallet, roles: ["manager", "cashier"] },
  { key: "inventory", ar: "الخامات", Icon: Package, roles: ["manager", "cashier"] },
  { key: "reports", ar: "تقارير", Icon: BarChart3, roles: ["manager"] },
  { key: "staff", ar: "الفريق", Icon: Users, roles: ["manager"] },
];

export function App() {
  const [session, setSession] = useState<Session | null>(() => loadSession());
  const [locked, setLocked] = useState(false);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!session || locked) return;
    const reset = () => {
      if (idleTimer.current) clearTimeout(idleTimer.current);
      idleTimer.current = setTimeout(() => setLocked(true), 3 * 60 * 1000);
    };
    reset();
    const events = ["pointerdown", "keydown", "touchstart"] as const;
    events.forEach((e) => window.addEventListener(e, reset));
    return () => {
      if (idleTimer.current) clearTimeout(idleTimer.current);
      events.forEach((e) => window.removeEventListener(e, reset));
    };
  }, [session, locked]);
  const [tab, setTab] = useState<Tab>("pos");
  // F12 opens the drawer from anywhere after login. On the sell screen the
  // Pos view handles F12 itself (drawer + cash sale), so skip it there.
  useEffect(() => {
    if (!session || locked || tab === "pos") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "F12") {
        e.preventDefault();
        if (!e.repeat) void openCashDrawer(session.name, "F12");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [session, locked, tab]);
  const [posMode, setPosMode] = useState<PosMode>("till");
  const [alertsOpen, setAlertsOpen] = useState(false);
  const dash = useQuery({
    queryKey: ["dashboard"],
    queryFn: () => api.getDashboard({}),
    enabled: session != null,
    refetchInterval: 15000,
  });

  if (!session || locked) {
    return (
      <StartScreen
        onUnlock={(s) => {
          storeSet(SESSION_KEY, JSON.stringify(s));
          setSession(s);
          setLocked(false);
          setTab("pos");
          setPosMode("till");
        }}
      />
    );
  }

  const { name: cashier, role } = session;
  const isManager = role === "manager";
  const showMoney = true;
  const newOrders = dash.data?.newOrders ?? [];
  const lowAlerts = dash.data?.alerts ?? [];
  const drawerShortage =
    dash.data?.shift?.variance != null && dash.data.shift.variance < 0 ? dash.data.shift.variance : null;
  const outItems = dash.data?.outItems ?? [];
  const expiring = dash.data?.expiring ?? [];
  const alertCount =
    newOrders.length + lowAlerts.length + outItems.length + expiring.length + (drawerShortage != null ? 1 : 0);
  const visibleTabs = ALL_TABS.filter((t) => t.roles.includes(role));
  const go = (t: Tab, m?: PosMode) => {
    setTab(t);
    if (m) setPosMode(m);
    setAlertsOpen(false);
  };

  const logout = () => {
    storeRemove(SESSION_KEY);
    setSession(null);
  };

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />

      {/* Header: brand, today's revenue, who is signed in */}
      <header className="border-b border-[var(--border)] bg-[var(--surface)] px-4 pt-safe">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 py-3">
          <p className="text-3xl leading-none font-extrabold text-[var(--accent)]">العرّاب</p>
          {showMoney ? (
            <div className="text-center">
              <p className="text-sm text-[var(--dim)]">مبيعات اليوم</p>
              <p className="num text-3xl leading-none font-extrabold text-[var(--accent)]">
                {dash.data ? egp(dash.data.today.sales) : "…"}
              </p>
              {dash.data && (
                <p className="num mt-0.5 text-sm text-[var(--dim)]">
                  {dash.data.today.ordersCount} طلب اليوم
                </p>
              )}
            </div>
          ) : (
            <p className="text-lg font-bold text-[var(--dim)]">شاشة التحضير</p>
          )}
          <div className="flex items-center gap-2">
            {showMoney && (
              <button
                type="button"
                onClick={() => setAlertsOpen(true)}
                aria-label={`التنبيهات${alertCount ? ` — ${alertCount} تنبيه` : ""}`}
                className="relative flex min-h-11 min-w-11 items-center justify-center rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-2 text-[var(--text)]"
              >
                <Bell size={22} />
                {alertCount > 0 && (
                  <span className="num absolute -top-2 -left-2 flex h-6 min-w-6 items-center justify-center rounded-full bg-[var(--danger)] px-1 text-sm font-bold text-white">
                    {alertCount}
                  </span>
                )}
              </button>
            )}
            <span className="hidden text-lg sm:block">
              <strong>{cashier}</strong>{" "}
              <span className="rounded-full bg-[var(--surface-2)] px-3 py-1 text-base font-bold text-[var(--dim)]">
                {ROLE_LABELS[role]}
              </span>
            </span>
            <button
              type="button"
              onClick={logout}
              aria-label="قفل الشاشة"
              className="flex min-h-11 items-center gap-1 rounded-[var(--radius)] border border-[var(--border)] px-3 py-2 text-base text-[var(--dim)]"
            >
              <LogOut size={15} /> قفل
            </button>
          </div>
        </div>
        {/* Desktop / tablet top nav */}
        <nav aria-label="أقسام النظام" className="mx-auto hidden max-w-7xl gap-1 pb-2 md:flex">
          {visibleTabs.map(({ key, ar, Icon }) => (
            <button
              key={`${key}-${ar}`}
              type="button"
              aria-current={tab === key ? "page" : undefined}
              onClick={() => setTab(key)}
              className={`flex min-h-12 items-center gap-2 rounded-full border px-6 py-2 text-lg ${
                tab === key
                  ? "border-[var(--accent)] bg-[var(--accent)] font-bold text-[var(--on-accent)]"
                  : "border-[var(--border)] bg-[var(--surface)] text-[var(--text)]"
              }`}
            >
              <Icon size={26} /> {ar}
            </button>
          ))}
        </nav>
      </header>

      <main className="mx-auto max-w-7xl px-3 pt-4 pb-44 md:pb-10">
        {tab === "pos" && <Pos cashier={cashier} mode={posMode} setMode={setPosMode} managerPin={isManager ? session.pin : ""} />}
        {tab === "drawer" && showMoney && <Drawer cashier={cashier} manager={isManager} />}
        {tab === "inventory" && <Inventory cashier={cashier} manager={isManager} />}
        {tab === "reports" && isManager && <Reports onGoInventory={() => setTab("inventory")} cashier={cashier} />}
        {tab === "staff" && isManager && <Staff actor={cashier} managerPin={session.pin} />}
      </main>

      {/* Mobile bottom nav */}
      <nav
        aria-label="أقسام النظام"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-[var(--border)] bg-[var(--surface)] pb-safe md:hidden"
      >
        <div
          className={`grid ${
            visibleTabs.length >= 5
              ? "grid-cols-5"
              : visibleTabs.length === 4
                ? "grid-cols-4"
                : visibleTabs.length === 3
                  ? "grid-cols-3"
                  : "grid-cols-2"
          }`}
        >
          {visibleTabs.map(({ key, ar, Icon }) => (
            <button
              key={`${key}-${ar}`}
              type="button"
              aria-current={tab === key ? "page" : undefined}
              onClick={() => setTab(key)}
              className={`flex min-h-16 flex-col items-center justify-center gap-1 py-2 text-base ${
                tab === key ? "font-bold text-[var(--accent)]" : "text-[var(--dim)]"
              }`}
            >
              <Icon size={26} />
              {ar}
            </button>
          ))}
        </div>
      </nav>

      {alertsOpen && (
        <Modal label="التنبيهات" onClose={() => setAlertsOpen(false)}>
          {alertCount === 0 ? (
            <p className="py-4 text-center text-xl font-bold text-[var(--good)]">مفيش تنبيهات ✓</p>
          ) : (
            <div className="space-y-2">
              {newOrders.map((o) => (
                <button key={o.id} type="button" onClick={() => go("pos", "queue")} className={`${btnGhost} w-full justify-start text-right`}>
                  <Bell size={20} className="shrink-0 text-[var(--accent)]" />
                  <span>طلب عميل جديد رقم <strong className="num">{o.number}</strong>{o.customerName ? ` · ${o.customerName}` : ""} — {egp(o.total)}</span>
                </button>
              ))}
              {drawerShortage != null && (
                <button type="button" onClick={() => go("drawer")} className={`${btnGhost} w-full justify-start text-right`}>
                  <AlertTriangle size={20} className="shrink-0 text-[var(--danger)]" />
                  <span>عجز في الدرج: <strong className="num">{egp(Math.abs(drawerShortage))}</strong></span>
                </button>
              )}
              {outItems.map((a) => (
                <button key={`out-${a.id}`} type="button" onClick={() => go("pos", "till")} className={`${btnGhost} w-full justify-start text-right`}>
                  <AlertTriangle size={20} className="shrink-0 text-[var(--danger)]" />
                  <span><strong>{a.nameAr}</strong> خلصت — مش متاحة للطلب</span>
                </button>
              ))}
              {expiring.map((a) => (
                <button key={`exp-${a.name}-${a.expiryDate}`} type="button" onClick={() => go("inventory")} className={`${btnGhost} w-full justify-start text-right`}>
                  <AlertTriangle size={20} className="shrink-0 text-[var(--danger)]" />
                  <span>
                    صلاحية <strong>{a.name}</strong>{" "}
                    {a.daysLeft < 0 ? "انتهت!" : a.daysLeft === 0 ? "تنتهي النهاردة!" : `باقي ${a.daysLeft} يوم`} ({a.expiryDate})
                  </span>
                </button>
              ))}
              {lowAlerts.map((a) => (
                <button key={a.id} type="button" onClick={() => go("inventory")} className={`${btnGhost} w-full justify-start text-right`}>
                  <AlertTriangle size={20} className="shrink-0 text-[var(--danger)]" />
                  <span>{a.status === "out" ? <><strong>{a.name}</strong> خلصت خالص</> : <><strong>{a.name}</strong> قربت تخلص — باقي {a.qty} {a.unit}</>}</span>
                </button>
              ))}
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}
