import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Eye, EyeOff, Pencil, Plus, Trash2 } from "lucide-react";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../../server/src/actions";
import { api, type ApiResponse } from "../api";
import { ROLE_LABELS, type StaffRole } from "../lib";
import { Card, Field, LoadError, Loading, Modal, Notice, SectionTitle, btnGhost, btnGold, inputCls } from "../components";

const FIELDS = actionFields<typeof Actions>();

type StaffRow = ApiResponse<typeof api, "listStaff">["staff"][number];

const ROLE_ORDER: StaffRole[] = ["manager", "cashier", "barista"];

/**
 * Manager-only: every staff member gets their own 4-digit code and a role.
 * The code is what they type on the start PIN pad; the role decides which
 * screens open for them.
 */
export function Staff({ actor, managerPin }: { actor: string; managerPin: string }) {
  const queryClient = useQueryClient();
  const q = useQuery({ queryKey: ["staff", managerPin], queryFn: () => api.listStaff({ managerPin }) });
  const [editing, setEditing] = useState<StaffRow | null>(null);
  const [adding, setAdding] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<StaffRow | null>(null);
  const [showPins, setShowPins] = useState(false);
  const [error, setError] = useState("");

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["staff"] });

  const save = useMutation({
    mutationFn: async (args: { id: number | null; name: string; pin: string; role: StaffRole; active: boolean }) =>
      await api.saveStaff({ ...args, actor, managerPin }),
    onSuccess: () => {
      setEditing(null);
      setAdding(false);
      setError("");
      invalidate();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "تعذّر الحفظ"),
  });

  const del = useMutation({
    mutationFn: async (id: number) => await api.deleteStaff({ id, actor, managerPin }),
    onSuccess: () => {
      setConfirmDelete(null);
      setError("");
      invalidate();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "تعذّر الحذف"),
  });

  if (q.isPending) return <Loading />;
  if (q.error)
    return (
      <LoadError message="تعذّر فتح أكواد الفريق. لو غيّرت رمزك من شوية، اقفل الشاشة وادخل بالرمز الجديد." />
    );

  const staff = q.data?.staff ?? [];

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SectionTitle ar="أكواد الدخول" />
          <div className="flex gap-2">
            <button
              type="button"
              className={btnGhost}
              aria-pressed={showPins}
              onClick={() => setShowPins(!showPins)}
            >
              {showPins ? <EyeOff size={20} /> : <Eye size={20} />}
              {showPins ? "إخفاء الأكواد" : "إظهار الأكواد"}
            </button>
            <button type="button" className={btnGold} onClick={() => { setError(""); setAdding(true); }}>
              <Plus size={22} /> شخص جديد
            </button>
          </div>
        </div>
        <p className="mb-3 text-lg text-[var(--dim)]">
          كل واحد بيكتب رمزه على شاشة البداية وبيفتح له اللي على قد صلاحيته بس.
        </p>
        {error && !editing && !adding && (
          <div className="mb-3">
            <Notice text={error} tone="error" />
          </div>
        )}
        {staff.length === 0 ? (
          <p className="py-6 text-center text-xl text-[var(--dim)]">لسه مفيش حسابات — ضيف أول شخص.</p>
        ) : (
          <ul className="divide-y divide-[var(--border)]">
            {staff.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-2xl font-bold">
                    {s.name}
                    {!s.active && <span className="mr-2 text-base font-bold text-[var(--danger)]">موقوف</span>}
                  </p>
                  <p className="text-lg text-[var(--dim)]">
                    {ROLE_LABELS[s.role as StaffRole] ?? s.role} · الرمز{" "}
                    <span className="num font-bold text-[var(--text)]">{showPins ? s.pin : "••••"}</span>
                  </p>
                </div>
                <span
                  className={`rounded-full px-4 py-1.5 text-lg font-bold ${
                    s.role === "manager"
                      ? "bg-[var(--accent)] text-[var(--on-accent)]"
                      : "bg-[var(--surface-2)] text-[var(--text)]"
                  }`}
                >
                  {ROLE_LABELS[s.role as StaffRole] ?? s.role}
                </span>
                <button type="button" className={btnGhost} aria-label={`تعديل ${s.name}`} onClick={() => { setError(""); setEditing(s); }}>
                  <Pencil size={20} /> تعديل
                </button>
                <button
                  type="button"
                  className={`${btnGhost} text-[var(--danger)]`}
                  aria-label={`حذف ${s.name}`}
                  onClick={() => { setError(""); setConfirmDelete(s); }}
                >
                  <Trash2 size={20} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {(adding || editing) && (
        <StaffForm
          initial={editing}
          saving={save.isPending}
          error={error}
          onClose={() => {
            setAdding(false);
            setEditing(null);
          }}
          onSave={(args) => save.mutate(args)}
        />
      )}

      {confirmDelete && (
        <Modal label={`حذف ${confirmDelete.name}؟`} onClose={() => setConfirmDelete(null)}>
          <p className="text-lg text-[var(--dim)]">
            رمزه هيتمسح ومش هيقدر يدخل تاني. سجل مبيعاته وحضوره القديم هيفضل زي ما هو.
          </p>
          {error && (
            <div className="mt-3">
              <Notice text={error} tone="error" />
            </div>
          )}
          <div className="mt-4 flex gap-2">
            <button
              type="button"
              className="inline-flex min-h-14 flex-1 items-center justify-center gap-2 rounded-[var(--radius)] bg-[var(--danger)] px-5 py-3 text-lg font-bold text-white disabled:opacity-50"
              disabled={del.isPending}
              onClick={() => del.mutate(confirmDelete.id)}
            >
              {del.isPending ? "جارٍ الحذف…" : "حذف نهائي"}
            </button>
            <button type="button" className={btnGhost} onClick={() => setConfirmDelete(null)}>
              إلغاء
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function StaffForm({
  initial,
  saving,
  error,
  onClose,
  onSave,
}: {
  initial: StaffRow | null;
  saving: boolean;
  error: string;
  onClose: () => void;
  onSave: (args: { id: number | null; name: string; pin: string; role: StaffRole; active: boolean }) => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [pin, setPin] = useState(initial?.pin ?? "");
  const [role, setRole] = useState<StaffRole>((initial?.role as StaffRole) ?? "cashier");
  const [active, setActive] = useState(initial?.active ?? true);
  const [localError, setLocalError] = useState("");

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 2) {
      setLocalError("اكتب الاسم");
      return;
    }
    if (!/^\d{4}$/.test(pin)) {
      setLocalError("الرمز لازم ٤ أرقام بالظبط");
      return;
    }
    onSave({ id: initial?.id ?? null, name: name.trim(), pin, role, active });
  };

  return (
    <Modal label={initial ? `تعديل ${initial.name}` : "شخص جديد"} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <Field label="الاسم">
          <input {...FIELDS.saveStaff.name} className={inputCls} autoFocus placeholder="مثال: أحمد" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="رمز الدخول (٤ أرقام)">
          <input
            {...FIELDS.saveStaff.pin}
            className={`${inputCls} num text-center text-3xl tracking-[0.5em]`}
            inputMode="numeric"
            placeholder="••••"
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
          />
        </Field>
        <div>
          <span className="mb-1 block text-base text-[var(--dim)]">الصلاحية</span>
          <div className="grid grid-cols-3 gap-2" role="group" aria-label="الصلاحية">
            {ROLE_ORDER.map((r) => (
              <button
                key={r}
                type="button"
                aria-pressed={role === r}
                onClick={() => setRole(r)}
                className={`min-h-14 rounded-[var(--radius)] border px-3 py-2 text-xl ${
                  role === r
                    ? "border-[var(--accent)] bg-[var(--accent)] font-bold text-[var(--on-accent)]"
                    : "border-[var(--border)] bg-[var(--surface)]"
                }`}
              >
                {ROLE_LABELS[r]}
              </button>
            ))}
          </div>
          <p className="mt-2 text-base text-[var(--dim)]">
            {role === "manager" && "المدير: كل حاجة — بيع ودرج وخامات وتقارير وأكواد الفريق."}
            {role === "cashier" && "الكاشير: البيع والدرج بس."}
            {role === "barista" && "الباريستا: طلبات التحضير والخامات بس — من غير فلوس."}
          </p>
        </div>
        {initial && (
          <label className="flex min-h-12 items-center gap-3 text-lg">
            <input type="checkbox" className="h-6 w-6" checked={active} onChange={(e) => setActive(e.target.checked)} />
            الحساب شغال (شيل العلامة لإيقافه مؤقتًا)
          </label>
        )}
        {(localError || error) && <Notice text={localError || error} tone="error" />}
        <button type="submit" className={`${btnGold} w-full`} disabled={saving}>
          {saving ? "جارٍ الحفظ…" : "حفظ"}
        </button>
      </form>
    </Modal>
  );
}
