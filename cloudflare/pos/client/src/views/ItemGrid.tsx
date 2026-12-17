import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Search } from "lucide-react";
import { api, type ApiResponse } from "../api";
import { CATEGORIES, categoryTile, fmt, fmtQty } from "../lib";
import { Field, LoadError, Loading, Modal, Notice, btnGhost, btnGold, inputCls } from "../components";

export type MenuItem = ApiResponse<typeof api, "getMenu">["items"][number];
export type CartLine = { item: MenuItem; qty: number };

export function unavailable(item: MenuItem): boolean {
  if (item.outOfStock) return true;
  if (item.stockQty != null) return item.stockQty <= 0;
  if (item.makeable != null) return item.makeable <= 0;
  return false;
}

export const chipCls = (active: boolean) =>
  `min-h-12 rounded-full border px-5 py-2 text-lg ${active ? "border-[var(--accent)] bg-[var(--accent)] font-bold text-[var(--on-accent)]" : "border-[var(--border)] bg-[var(--surface)] text-[var(--text)]"}`;

/**
 * Two-step tile flow, like the cafe's own till: first huge colored category
 * tiles; tap one and you get big item tiles with name + price only.
 * Searching skips straight to matching items.
 */
export function ItemGrid({
  cart,
  onAdd,
  staff = false,
  actor = "",
}: {
  cart: Map<number, CartLine>;
  onAdd: (item: MenuItem) => void;
  staff?: boolean;
  actor?: string;
}) {
  const queryClient = useQueryClient();
  const [recipeItem, setRecipeItem] = useState<MenuItem | null>(null);
  const setOut = useMutation({
    mutationFn: async (item: MenuItem) =>
      await api.setOutOfStock({ menuItemId: item.id, inventoryId: null, out: !item.outOfStock, actor }),
    onSuccess: () => queryClient.invalidateQueries(),
  });
  const menu = useQuery({ queryKey: ["menu"], queryFn: () => api.getMenu({}) });
  const [category, setCategory] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const items = useMemo(() => (menu.data?.items ?? []).filter((i) => i.active), [menu.data]);
  const searching = search.trim().length > 0;
  const visible = items.filter((i) => {
    const q = search.trim().toLowerCase();
    if (q) return i.nameAr.includes(search.trim()) || i.nameEn.toLowerCase().includes(q) || i.code.toLowerCase().includes(q);
    return category != null && i.category === category;
  });
  const activeCategory = CATEGORIES.find((c) => c.key === category);

  if (menu.isPending) return <Loading />;
  if (menu.error) return <LoadError message={String(menu.error)} />;

  const itemTile = (item: MenuItem) => {
    const inCart = cart.get(item.id)?.qty ?? 0;
    const off = unavailable(item);
    return (
      <div key={item.id}>
        <button
          type="button"
          disabled={off}
          onClick={() => onAdd(item)}
          aria-label={`إضافة ${item.nameAr}`}
          className={`relative min-h-32 w-full rounded-[var(--radius)] border-2 p-4 text-right shadow-sm ${
            inCart > 0 ? "border-[var(--accent)] bg-[var(--surface-2)]" : "border-[var(--border)] bg-[var(--surface)]"
          } ${off ? "opacity-50" : ""}`}
        >
          {inCart > 0 && (
            <span className="num absolute top-2 left-2 flex h-9 min-w-9 items-center justify-center rounded-full bg-[var(--accent)] px-1 text-xl font-bold text-[var(--on-accent)]">
              {inCart}
            </span>
          )}
          <span className="block text-2xl leading-snug font-bold">{item.nameAr}</span>
          <span className="num mt-2 block text-3xl font-extrabold text-[var(--accent)]">
            {fmt(item.price)} <span className="text-base font-bold">جنيه</span>
          </span>
          {off && <span className="mt-1 block text-lg font-bold text-[var(--danger)]">خلص</span>}
        </button>
        {staff && (
          <div className="mt-1 grid grid-cols-2 gap-1">
            <button type="button" className="min-h-11 rounded-lg border border-[var(--border)] bg-[var(--surface)] text-base" onClick={() => setRecipeItem(item)}>
              المكونات
            </button>
            <button
              type="button"
              disabled={setOut.isPending}
              className={`min-h-11 rounded-lg border bg-[var(--surface)] text-base font-bold ${item.outOfStock ? "border-[var(--good)] text-[var(--good)]" : "border-[var(--danger)] text-[var(--danger)]"}`}
              onClick={() => setOut.mutate(item)}
            >
              {item.outOfStock ? "رجع ✓" : "خلصت الخامة"}
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <div>
      <div className="relative mb-4">
        <Search className="pointer-events-none absolute top-1/2 right-4 -translate-y-1/2 text-[var(--dim)]" size={24} />
        <input
          aria-label="ابحث عن صنف"
          className={`${inputCls} min-h-14 pr-12 text-xl`}
          placeholder="ابحث عن صنف…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {searching ? (
        <>
          {visible.length === 0 && <p className="py-8 text-center text-xl text-[var(--dim)]">لا توجد أصناف مطابقة.</p>}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">{visible.map(itemTile)}</div>
        </>
      ) : category == null ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3" role="list" aria-label="أقسام المنيو">
          {CATEGORIES.map((c) => {
            const tile = categoryTile(c.key);
            const count = items.filter((i) => i.category === c.key).length;
            if (count === 0) return null;
            return (
              <button
                key={c.key}
                type="button"
                onClick={() => setCategory(c.key)}
                aria-label={`قسم ${c.ar}`}
                className="flex min-h-36 flex-col items-center justify-center gap-1 rounded-[var(--radius)] p-4 text-center shadow-sm sm:min-h-44"
                style={{ backgroundColor: tile.bg, color: tile.fg }}
              >
                <span className="text-3xl font-extrabold sm:text-4xl">{c.ar}</span>
                <span className="num text-sm font-bold tracking-widest uppercase opacity-80" dir="ltr">{c.en}</span>
                <span className="num mt-1 text-base font-bold opacity-80">{count} صنف</span>
              </button>
            );
          })}
        </div>
      ) : (
        <>
          <div className="mb-4 flex items-center gap-3">
            <button
              type="button"
              onClick={() => setCategory(null)}
              className="flex min-h-14 items-center gap-2 rounded-full bg-[var(--accent)] px-6 text-xl font-bold text-[var(--on-accent)]"
            >
              <ArrowRight size={24} /> كل الأقسام
            </button>
            {activeCategory && (
              <span
                className="flex min-h-14 items-center rounded-full px-6 text-2xl font-extrabold"
                style={{ backgroundColor: categoryTile(activeCategory.key).bg, color: categoryTile(activeCategory.key).fg }}
              >
                {activeCategory.ar}
              </span>
            )}
          </div>
          {visible.length === 0 && <p className="py-8 text-center text-xl text-[var(--dim)]">القسم ده فاضي.</p>}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">{visible.map(itemTile)}</div>
        </>
      )}
      {recipeItem && <RecipeModal item={recipeItem} actor={actor} onClose={() => setRecipeItem(null)} />}
    </div>
  );
}

/** Recipe of one item with amounts — staff can edit quantities right here. */
function RecipeModal({ item, actor, onClose }: { item: MenuItem; actor: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const invQ = useQuery({ queryKey: ["inventory"], queryFn: () => api.getInventory({}) });
  const [lines, setLines] = useState<{ inventoryId: number; qty: string }[]>([]);
  const [newInv, setNewInv] = useState(0);
  const [newQty, setNewQty] = useState("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    const found = invQ.data?.recipes.find((r) => r.menuItemId === item.id);
    setLines(found ? found.lines.map((l) => ({ inventoryId: l.inventoryId, qty: String(l.qtyPerUnit) })) : []);
  }, [invQ.data, item.id]);

  const save = useMutation({
    mutationFn: async () =>
      await api.saveRecipe({
        menuItemId: item.id,
        lines: lines.filter((l) => Number(l.qty) > 0).map((l) => ({ inventoryId: l.inventoryId, qtyPerUnit: Number(l.qty) })),
      }),
    onSuccess: () => { setSaved(true); setError(""); queryClient.invalidateQueries(); },
    onError: (e) => setError(e instanceof Error ? e.message : "تعذّر الحفظ"),
  });
  const setOut = useMutation({
    mutationFn: async (args: { inventoryId: number; out: boolean }) =>
      await api.setOutOfStock({ menuItemId: null, inventoryId: args.inventoryId, out: args.out, actor }),
    onSuccess: () => queryClient.invalidateQueries(),
  });

  const invItems = invQ.data?.items ?? [];
  return (
    <Modal label={`مكونات ${item.nameAr}`} onClose={onClose}>
      {invQ.isPending ? (
        <Loading />
      ) : (
        <div className="space-y-3">
          {lines.length === 0 && <p className="text-lg text-[var(--dim)]">لسه مفيش مكونات مسجلة للصنف ده.</p>}
          {lines.map((l, idx) => {
            const inv = invItems.find((i) => i.id === l.inventoryId);
            return (
              <div key={idx} className="flex flex-wrap items-end gap-2">
                <div className="min-w-32 flex-1">
                  <p className="text-lg font-bold">{inv?.name ?? "—"}</p>
                  <p className="text-sm text-[var(--dim)]">
                    المتاح {inv ? fmtQty(inv.qty) : "—"} {inv?.unit ?? ""}
                    {inv?.outOfStock && <span className="font-bold text-[var(--danger)]"> · خلصت</span>}
                  </p>
                </div>
                <label className="block w-28">
                  <span className="mb-1 block text-sm text-[var(--dim)]">الكمية ({inv?.unit ?? ""})</span>
                  <input
                    aria-label={`كمية ${inv?.name ?? ""}`}
                    className={inputCls}
                    inputMode="decimal"
                    value={l.qty}
                    onChange={(e) => setLines(lines.map((x, i) => (i === idx ? { ...x, qty: e.target.value } : x)))}
                  />
                </label>
                {inv && (
                  <button
                    type="button"
                    disabled={setOut.isPending}
                    className={`min-h-12 rounded-lg border px-3 text-base font-bold ${inv.outOfStock ? "border-[var(--good)] text-[var(--good)]" : "border-[var(--danger)] text-[var(--danger)]"}`}
                    onClick={() => setOut.mutate({ inventoryId: inv.id, out: !inv.outOfStock })}
                  >
                    {inv.outOfStock ? "رجعت ✓" : "خلصت الخامة"}
                  </button>
                )}
                <button type="button" aria-label={`حذف ${inv?.name ?? ""}`} className={btnGhost} onClick={() => setLines(lines.filter((_, i) => i !== idx))}>
                  حذف
                </button>
              </div>
            );
          })}
          <div className="grid gap-2 sm:grid-cols-2">
            <Field label="ضيف خامة">
              <select aria-label="خامة جديدة" className={inputCls} value={newInv} onChange={(e) => setNewInv(Number(e.target.value))}>
                <option value={0}>اختر خامة…</option>
                {invItems.map((i) => (
                  <option key={i.id} value={i.id}>{i.name} ({i.unit})</option>
                ))}
              </select>
            </Field>
            <Field label="الكمية لكل طلب">
              <input className={inputCls} inputMode="decimal" placeholder="مثال: 0.018" value={newQty} onChange={(e) => setNewQty(e.target.value)} />
            </Field>
          </div>
          <button
            type="button"
            className={`${btnGhost} w-full`}
            disabled={!newInv || !(Number(newQty) > 0)}
            onClick={() => { setLines([...lines, { inventoryId: newInv, qty: newQty }]); setNewInv(0); setNewQty(""); setSaved(false); }}
          >
            ضيف المكوّن
          </button>
          {error && <Notice text={error} tone="error" />}
          {saved && <Notice text="اتحفظت المكونات ✓" tone="success" />}
          <button type="button" className={`${btnGold} w-full`} disabled={save.isPending} onClick={() => save.mutate()}>
            حفظ المكونات
          </button>
        </div>
      )}
    </Modal>
  );
}
