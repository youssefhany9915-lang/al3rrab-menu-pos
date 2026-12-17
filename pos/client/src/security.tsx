import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { api } from "./api";
import { Modal, Notice, btnGhost, btnGold, inputCls } from "./components";

// The large-discount threshold lives on this device. Manager approval is no
// longer a separate shared PIN: any active manager's own staff code works.
const THRESHOLD_KEY = "al3rrab-discount-threshold";
const memory = new Map<string, string>();

function get(key: string): string | null {
  try {
    return localStorage.getItem(key) ?? memory.get(key) ?? null;
  } catch {
    return memory.get(key) ?? null;
  }
}
function set(key: string, value: string) {
  memory.set(key, value);
  try {
    localStorage.setItem(key, value);
  } catch {
    // in-memory fallback keeps the session working
  }
}

export const getDiscountThreshold = () => {
  const v = Number(get(THRESHOLD_KEY));
  return v > 0 && v <= 100 ? v : 20;
};
export const setDiscountThreshold = (v: number) => set(THRESHOLD_KEY, String(v));

/** Ask for a manager's own staff code; verified against the staff accounts. */
export function ManagerPinModal({
  title,
  onOk,
  onClose,
}: {
  title: string;
  onOk: () => void;
  onClose: () => void;
}) {
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const verify = useMutation({
    mutationFn: async (p: string) => await api.loginWithPin({ pin: p }),
    onSuccess: (res) => {
      if (res.role === "manager") onOk();
      else setError("الرمز ده مش رمز مدير — العملية دي للمدير بس");
    },
    onError: (e) => setError(e instanceof Error ? e.message : "الرمز غير صحيح"),
  });
  const submit = () => {
    setError("");
    if (!/^\d{4}$/.test(pin.trim())) {
      setError("اكتب رمز المدير (٤ أرقام)");
      return;
    }
    verify.mutate(pin.trim());
  };
  return (
    <Modal label={title} onClose={onClose}>
      <p className="mb-3 text-lg text-[var(--dim)]">
        العملية دي محتاجة رمز مدير — اكتب رمزك الشخصي.
      </p>
      <input
        aria-label="رمز المدير"
        className={`${inputCls} num text-center text-3xl tracking-[0.5em]`}
        type="password"
        inputMode="numeric"
        autoFocus
        placeholder="••••"
        value={pin}
        onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
        onKeyDown={(e) => e.key === "Enter" && submit()}
      />
      {error && (
        <div className="mt-3">
          <Notice text={error} tone="error" />
        </div>
      )}
      <div className="mt-4 flex gap-2">
        <button type="button" className={`${btnGold} flex-1`} disabled={verify.isPending} onClick={submit}>
          {verify.isPending ? "جارٍ التحقق…" : "تأكيد"}
        </button>
        <button type="button" className={btnGhost} onClick={onClose}>
          إلغاء
        </button>
      </div>
    </Modal>
  );
}
