import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ChevronDown, Pencil, Plus, Trash2 } from "lucide-react";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../../server/src/actions";
import { api, type ApiResponse } from "../api";
import { CATEGORIES, MOVE_KIND_LABELS, categoryOf, egp, fmtQty, timeLabel } from "../lib";
import {
Card,
Field,
LoadError,
Loading,
Modal,
More,
Notice,
SectionTitle,
Stat,
StockChip,
btnGhost,
btnGold,
inputCls,
} from "../components";

const FIELDS = actionFields<typeof Actions>();
type MenuItem = ApiResponse<typeof api, "getMenu">["items"][number];
type InvItem = ApiResponse<typeof api, "getInventory">["items"][number];

const emptyProduct = { nameAr: "", nameEn: "", code: "", category: "hot-coffee", price: "", stock: "", expiry: "" };

export function Inventory({ cashier = "", manager = true }: { cashier?: string; manager?: boolean }) {
  const queryClient = useQueryClient();
  const menuQ = useQuery({ queryKey: ["menu"], queryFn: () => api.getMenu({}) });
  const invQ = useQuery({ queryKey: ["inventory"], queryFn: () => api.getInventory({}) });
  const [error, setError] = useState("");
  const [expanded, setExpanded] = useState<number | null>(null);
  const invalidate = () => queryClient.invalidateQueries();

  // --- Product modal state
  const [productModal, setProductModal] = useState<null | { id: number | null; form: typeof emptyProduct; ready: boolean }>(null);
  const [confirmDelete, setConfirmDelete] = useState<MenuItem | null>(null);

  const saveProduct = useMutation({
    mutationFn: async () => {
      if (!productModal) throw new Error("—");
      const f = productModal.form;
      return await api.saveMenuItem({
        id: productModal.id,
        nameAr: f.nameAr.trim(),
        nameEn: f.nameEn.trim(),
        category: f.category,
        price: Number(f.price) || 0,
        code: f.code.trim(),
        stockQty: productModal.ready ? Number(f.stock) || 0 : null,
        expiryDate: f.expiry || null,
      });
    },
    onSuccess: () => {
      setProductModal(null);
      setError("");
      invalidate();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "تعذّر حفظ المنتج"),
  });
  const toggleActive = useMutation({
    mutationFn: async (item: MenuItem) => await api.setMenuItemActive({ id: item.id, active: !item.active }),
    onSuccess: invalidate,
    onError: (e) => setError(e instanceof Error ? e.message : "تعذّر التعديل"),
  });
  const deleteProduct = useMutation({
    mutationFn: async (id: number) => await api.deleteMenuItem({ id }),
    onSuccess: () => {
      setConfirmDelete(null);
      invalidate();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "تعذّر الحذف"),
  });

  // --- Raw material forms
  const [stockForm, setStockForm] = useState<null | { item: InvItem; kind: "purchase" | "waste" | "correction"; qty: string; note: string }>(null);
  const [itemForm, setItemForm] = useState<null | { id: number | null; name: string; unit: string; minLevel: string; costPerUnit: string; expiry: string; supplierPhone: string }>(null);
  const adjust = useMutation({
    mutationFn: async () => {
      if (!stockForm) throw new Error("—");
      return await api.adjustStock({
        inventoryId: stockForm.item.id,
        kind: stockForm.kind,
        qty: Number(stockForm.qty) || 0,
        note: stockForm.note.trim(),
        actor: cashier,
      });
    },
    onSuccess: () => {
      setStockForm(null);
      setError("");
      invalidate();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "تعذّر تسجيل الحركة"),
  });
  const saveItem = useMutation({
    mutationFn: async () => {
      if (!itemForm) throw new Error("—");
      return await api.saveInventoryItem({
        id: itemForm.id,
        name: itemForm.name.trim(),
        unit: itemForm.unit.trim(),
        minLevel: Number(itemForm.minLevel) || 0,
        costPerUnit: Number(itemForm.costPerUnit) || 0,
        expiryDate: itemForm.expiry || null,
        supplierPhone: itemForm.supplierPhone.trim(),
      });
    },
    onSuccess: () => {
      setItemForm(null);
      setError("");
      invalidate();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "تعذّر حفظ الخامة"),
  });

  const setOut = useMutation({
    mutationFn: async (item: InvItem) =>
      await api.setOutOfStock({ menuItemId: null, inventoryId: item.id, out: !item.outOfStock, actor: cashier }),
    onSuccess: invalidate,
    onError: (e) => setError(e instanceof Error ? e.message : "تعذّر التحديث"),
  });

  // --- Recipe editor
  const [recipeItemId, setRecipeItemId] = useState<number | null>(null);
  const [recipeLines, setRecipeLines] = useState<{ inventoryId: number; qtyPerUnit: number }[]>([]);
  const [newLineInv, setNewLineInv] = useState<number>(0);
  const [newLineQty, setNewLineQty] = useState("");
  const recipes = useMemo(() => invQ.data?.recipes ?? [], [invQ.data]);
  useEffect(() => {
    if (recipeItemId == null) return;
    const found = recipes.find((r) => r.menuItemId === recipeItemId);
    setRecipeLines(found ? found.lines.map((l) => ({ ...l })) : []);
  }, [recipeItemId, recipes]);
  const saveRecipe = useMutation({
    mutationFn: async () => {
      if (recipeItemId == null) throw new Error("—");
      return await api.saveRecipe({ menuItemId: recipeItemId, lines: recipeLines });
    },
    onSuccess: () => {
      setError("");
      invalidate();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "تعذّر حفظ الوصفة"),
  });

  if (menuQ.isPending || invQ.isPending) return <Loading />;
  if (menuQ.error) return <LoadError message={String(menuQ.error)} />;
  if (invQ.error) return <LoadError message={String(invQ.error)} />;
  const products = menuQ.data.items;
  const inv = invQ.data;
  const lowCount = inv.items.filter((i) => i.status !== "ok").length;

  const alerts = inv.items.filter((i) => i.status !== "ok");

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      {error && <Notice text={error} tone="error" />}

      {/* التنبيهات أول حاجة */}
      {alerts.length > 0 ? (
        <Card className="border-2 border-[var(--danger)]">
          <p className="flex items-center gap-2 text-xl font-bold text-[var(--danger)]">
            <AlertTriangle size={22} /> خامات محتاجة طلب
          </p>
          <ul className="mt-2 space-y-1 text-lg">
            {alerts.map((a) => (
              <li key={a.id}>
                {a.status === "out" ? (
                  <><strong>{a.name}</strong> خلصت خالص</>
                ) : (
                  <><strong>{a.name}</strong> قربت تخلص — باقي <span className="num">{fmtQty(a.qty)}</span> {a.unit}</>
                )}
              </li>
            ))}
          </ul>
        </Card>
      ) : (
        <p className="rounded-[var(--radius)] border border-[var(--good)] bg-[var(--bg-deep)] px-4 py-3 text-center text-lg font-bold text-[var(--good)]">
          ✓ كل الخامات متوفرة
        </p>
      )}

      {/* الخامات */}
      <Card>
        <div className="mb-1 flex items-center justify-between gap-2">
          <h2 className="font-display text-2xl font-bold">الخامات</h2>
          {manager && (
            <button
              type="button"
              className={btnGold}
              onClick={() => setItemForm({ id: null, name: "", unit: "", minLevel: "", costPerUnit: "", expiry: "", supplierPhone: "" })}
            >
              <Plus size={18} /> خامة جديدة
            </button>
          )}
        </div>
        <p className="mb-2 text-base text-[var(--dim)]">دوس على أي خامة عشان تسجّل شراء أو هالك أو جرد.</p>
        <ul className="divide-y divide-[var(--border)]">
          {inv.items.map((item) => {
            const isOpen = expanded === item.id;
            return (
              <li key={item.id} className="py-1">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setExpanded(isOpen ? null : item.id)}
                  className="flex min-h-16 w-full items-center gap-3 py-2 text-right"
                >
                  <span className="font-display flex-1 text-xl font-bold">{item.name}</span>
                  <StockChip status={item.status} />
                  <span className="num text-xl font-bold">
                    {fmtQty(item.qty)} <span className="text-sm font-normal text-[var(--dim)]">{item.unit}</span>
                  </span>
                  {item.expiryDate && (
                    <span className={`text-sm font-bold ${item.expiryDate <= new Date().toISOString().slice(0, 10) ? "text-[var(--danger)]" : "text-[var(--dim)]"}`}>
                      صلاحية {item.expiryDate}
                    </span>
                  )}
                  <ChevronDown size={20} className={`text-[var(--dim)] ${isOpen ? "rotate-180" : ""}`} />
                </button>

                {isOpen && (
                  <div className="pb-3">
                    <button
                      type="button"
                      disabled={setOut.isPending}
                      className={`mb-2 min-h-12 w-full rounded-lg border text-lg font-bold ${item.outOfStock ? "border-[var(--good)] text-[var(--good)]" : "border-[var(--danger)] text-[var(--danger)]"}`}
                      onClick={() => setOut.mutate(item)}
                    >
                      {item.outOfStock ? "رجعت الخامة ✓" : "خلصت الخامة"}
                    </button>
                    {manager && (
                    <div className="grid grid-cols-3 gap-2">
                      <button type="button" className={btnGold} onClick={() => setStockForm({ item, kind: "purchase", qty: "", note: "" })}>
                        شراء +
                      </button>
                      <button type="button" className={btnGhost} onClick={() => setStockForm({ item, kind: "waste", qty: "", note: "" })}>
                        هالك −
                      </button>
                      <button type="button" className={btnGhost} onClick={() => setStockForm({ item, kind: "correction", qty: String(item.qty), note: "" })}>
                        جرد
                      </button>
                    </div>
                    )}
                    {stockForm?.item.id === item.id && (
                      <div className="mt-3 space-y-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg-deep)] p-3">
                        <Field
                          label={
                            stockForm.kind === "purchase"
                              ? `اشتريت كام؟ (${item.unit})`
                              : stockForm.kind === "waste"
                                ? `الهالك كام؟ (${item.unit})`
                                : `عدّيت كام فعليًا؟ (${item.unit})`
                          }
                        >
                          <input
                            {...FIELDS.adjustStock.qty}
                            className={inputCls}
                            inputMode="decimal"
                            autoFocus
                            value={stockForm.qty}
                            onChange={(e) => setStockForm({ ...stockForm, qty: e.target.value })}
                          />
                        </Field>
                        <Field label="ملحوظة (اختياري)">
                          <input
                            {...FIELDS.adjustStock.note}
                            className={inputCls}
                            value={stockForm.note}
                            onChange={(e) => setStockForm({ ...stockForm, note: e.target.value })}
                          />
                        </Field>
                        <div className="flex gap-2">
                          <button type="button" className={`${btnGold} flex-1`} disabled={adjust.isPending || stockForm.qty.trim() === ""} onClick={() => adjust.mutate()}>
                            حفظ
                          </button>
                          <button type="button" className={btnGhost} onClick={() => setStockForm(null)}>
                            إلغاء
                          </button>
                        </div>
                      </div>
                    )}
                    {item.supplierPhone && (
                      <a
                        className={`${btnGold} mt-2 w-full`}
                        href={`https://wa.me/${item.supplierPhone.replace(/[^0-9]/g, "").replace(/^0/, "20")}?text=${encodeURIComponent(`أهلًا، محتاجين نطلب ${item.name} — المتاح عندنا ${fmtQty(item.qty)} ${item.unit}. ممكن تبعتولنا كمية جديدة؟ شكرًا — العرّاب`)}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        اطلب من المورد واتساب
                      </a>
                    )}
                    <button
                      type="button"
                      className="mt-2 text-base text-[var(--dim)] underline"
                      onClick={() =>
                        setItemForm({
                          id: item.id,
                          name: item.name,
                          unit: item.unit,
                          minLevel: String(item.minLevel),
                          costPerUnit: String(item.costPerUnit),
                          expiry: item.expiryDate ?? "",
                          supplierPhone: item.supplierPhone ?? "",
                        })
                      }
                    >
                      تعديل بيانات {item.name} (الحد الأدنى {fmtQty(item.minLevel)} {item.unit})
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </Card>

      {manager && (
      <More>
        <div className="grid grid-cols-2 gap-2">
          <Stat label="قيمة الخامات" value={egp(inv.totalValue)} />
          <Stat label="خامات ناقصة" value={String(lowCount)} tone={lowCount > 0 ? "bad" : "good"} />
        </div>

        {/* المنتجات */}
        <Card>
          <div className="flex items-start justify-between gap-2">
            <SectionTitle ar="المنتجات والأسعار" />
            <button
              type="button"
              className={btnGold}
              onClick={() => setProductModal({ id: null, form: { ...emptyProduct }, ready: false })}
            >
              <Plus size={16} /> منتج جديد
            </button>
          </div>
          <ul className="divide-y divide-[var(--border)]">
            {products.map((p) => (
              <li key={p.id} className="py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-display min-w-32 flex-1 text-lg font-bold">
                    {p.nameAr}
                    {!p.active && <span className="mr-2 text-sm text-[var(--danger)]">(مخفي)</span>}
                  </span>
                  <span className="text-base text-[var(--dim)]">{categoryOf(p.category).ar}</span>
                  <span className="num text-lg font-bold">{egp(p.price)}</span>
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-1">
                  <span className="ml-auto text-sm text-[var(--dim)]">
                    {p.stockQty != null
                      ? `مخزون جاهز: ${fmtQty(p.stockQty)}`
                      : p.makeable != null
                        ? `يكفي ≈ ${p.makeable} طلب`
                        : "يُصنع عند الطلب"}
                  </span>
                  <button
                    type="button"
                    aria-label={`تعديل ${p.nameAr}`}
                    className={btnGhost}
                    onClick={() =>
                      setProductModal({
                        id: p.id,
                        ready: p.stockQty != null,
                        form: {
                          nameAr: p.nameAr,
                          nameEn: p.nameEn,
                          code: p.code,
                          category: p.category,
                          price: String(p.price),
                          stock: p.stockQty != null ? String(p.stockQty) : "",
                          expiry: p.expiryDate ?? "",
                        },
                      })
                    }
                  >
                    <Pencil size={14} /> تعديل
                  </button>
                  <button type="button" aria-label={`${p.active ? "إخفاء" : "إظهار"} ${p.nameAr}`} className={btnGhost} onClick={() => toggleActive.mutate(p)}>
                    {p.active ? "إخفاء" : "إظهار"}
                  </button>
                  <button type="button" aria-label={`حذف ${p.nameAr}`} className={`${btnGhost} text-[var(--danger)]`} onClick={() => setConfirmDelete(p)}>
                    <Trash2 size={14} />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </Card>

        {/* الوصفات */}
        <Card>
          <SectionTitle ar="مكونات كل صنف" />
          <p className="mb-3 text-base text-[var(--dim)]">
            حدّد مكونات الصنف، والخامات هتتخصم لوحدها مع كل بيع.
          </p>
          <Field label="الصنف">
            <select
              aria-label="اختيار صنف لتحرير مكوناته"
              className={inputCls}
              value={recipeItemId ?? ""}
              onChange={(e) => setRecipeItemId(e.target.value ? Number(e.target.value) : null)}
            >
              <option value="">اختر صنفًا…</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nameAr}
                </option>
              ))}
            </select>
          </Field>
          {recipeItemId != null && (
            <div className="mt-3">
              {recipeLines.length === 0 ? (
                <p className="text-base text-[var(--dim)]">لسه مفيش مكونات للصنف ده.</p>
              ) : (
                <ul className="divide-y divide-[var(--border)]">
                  {recipeLines.map((l, idx) => {
                    const invItem = inv.items.find((i) => i.id === l.inventoryId);
                    return (
                      <li key={idx} className="flex items-center justify-between py-2.5 text-base">
                        <span>
                          {invItem?.name ?? "—"} — <span className="num">{fmtQty(l.qtyPerUnit)}</span> {invItem?.unit ?? ""} لكل طلب
                        </span>
                        <button
                          type="button"
                          aria-label={`حذف مكوّن ${invItem?.name ?? ""}`}
                          className="flex h-11 w-11 items-center justify-center text-[var(--danger)]"
                          onClick={() => setRecipeLines(recipeLines.filter((_, i) => i !== idx))}
                        >
                          <Trash2 size={18} />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <Field label="خامة">
                  <select aria-label="خامة جديدة للمكونات" className={inputCls} value={newLineInv} onChange={(e) => setNewLineInv(Number(e.target.value))}>
                    <option value={0}>اختر خامة…</option>
                    {inv.items.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.name} ({i.unit})
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="الكمية لكل طلب">
                  <input className={inputCls} inputMode="decimal" placeholder="مثال: 0.018" value={newLineQty} onChange={(e) => setNewLineQty(e.target.value)} />
                </Field>
              </div>
              <div className="mt-3 flex gap-2">
                <button
                  type="button"
                  className={`${btnGhost} flex-1`}
                  disabled={!newLineInv || !(Number(newLineQty) > 0)}
                  onClick={() => {
                    setRecipeLines([...recipeLines, { inventoryId: newLineInv, qtyPerUnit: Number(newLineQty) }]);
                    setNewLineQty("");
                    setNewLineInv(0);
                  }}
                >
                  <Plus size={16} /> ضيف مكوّن
                </button>
                <button type="button" className={`${btnGold} flex-1`} disabled={saveRecipe.isPending} onClick={() => saveRecipe.mutate()}>
                  حفظ المكونات
                </button>
              </div>
            </div>
          )}
        </Card>

        {/* الحركات */}
        <Card>
          <SectionTitle ar="آخر حركات الخامات" />
          {inv.movements.length === 0 ? (
            <p className="text-base text-[var(--dim)]">لسه مفيش حركات.</p>
          ) : (
            <ul className="divide-y divide-[var(--border)]">
              {inv.movements.map((m) => (
                <li key={m.id} className="flex items-center justify-between py-2.5 text-base">
                  <span>
                    <strong>{m.itemName}</strong>
                    <span className="text-[var(--dim)]">
                      {" "}· {MOVE_KIND_LABELS[m.kind] ?? m.kind}
                      {m.note && ` · ${m.note}`} · {timeLabel(m.createdAt)}
                    </span>
                  </span>
                  <span className={`num font-bold ${m.qtyDelta < 0 ? "text-[var(--danger)]" : "text-[var(--good)]"}`}>
                    {m.qtyDelta > 0 ? "+" : ""}{fmtQty(m.qtyDelta)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </More>
      )}

      {/* ---------- Product modal ---------- */}
      {productModal && (
        <Modal
          label={productModal.id ? "تعديل منتج" : "منتج جديد"}
          onClose={() => setProductModal(null)}
        >
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <Field label="الاسم بالعربية">
                <input
                  {...FIELDS.saveMenuItem.nameAr}
                  className={inputCls}
                  value={productModal.form.nameAr}
                  onChange={(e) => setProductModal({ ...productModal, form: { ...productModal.form, nameAr: e.target.value } })}
                />
              </Field>
              <Field label="الاسم بالإنجليزية">
                <input
                  {...FIELDS.saveMenuItem.nameEn}
                  className={inputCls}
                  value={productModal.form.nameEn}
                  onChange={(e) => setProductModal({ ...productModal, form: { ...productModal.form, nameEn: e.target.value } })}
                />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Field label="كود الباركود">
                <input
                  {...FIELDS.saveMenuItem.code}
                  className={inputCls}
                  placeholder="يُولّد تلقائيًا إن تُرك فارغًا"
                  value={productModal.form.code}
                  onChange={(e) => setProductModal({ ...productModal, form: { ...productModal.form, code: e.target.value } })}
                />
              </Field>
              <Field label="القسم">
                <select
                  aria-label="قسم المنتج"
                  className={inputCls}
                  value={productModal.form.category}
                  onChange={(e) => setProductModal({ ...productModal, form: { ...productModal.form, category: e.target.value } })}
                >
                  {CATEGORIES.map((c) => (
                    <option key={c.key} value={c.key}>
                      {c.ar} — {c.en}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <Field label="السعر (جنيه)">
              <input
                {...FIELDS.saveMenuItem.price}
                className={inputCls}
                inputMode="decimal"
                value={productModal.form.price}
                onChange={(e) => setProductModal({ ...productModal, form: { ...productModal.form, price: e.target.value } })}
              />
            </Field>
            <Field label="تاريخ الصلاحية (اختياري — للحلويات)">
              <input type="date" aria-label="تاريخ صلاحية المنتج" className={inputCls} value={productModal.form.expiry} onChange={(e) => setProductModal({ ...productModal, form: { ...productModal.form, expiry: e.target.value } })} />
            </Field>
            <Field label="تتبّع المخزون">
              <select
                aria-label="طريقة تتبع مخزون المنتج"
                className={inputCls}
                value={productModal.ready ? "ready" : "recipe"}
                onChange={(e) => setProductModal({ ...productModal, ready: e.target.value === "ready" })}
              >
                <option value="recipe">يُصنع عند الطلب — الخصم من الخامات بالوصفة</option>
                <option value="ready">منتج جاهز — مخزون يُخصم مع كل بيع</option>
              </select>
            </Field>
            {productModal.ready && (
              <Field label="المخزون الجاهز الحالي (عدد)">
                <input
                  {...FIELDS.saveMenuItem.stockQty}
                  className={inputCls}
                  inputMode="decimal"
                  value={productModal.form.stock}
                  onChange={(e) => setProductModal({ ...productModal, form: { ...productModal.form, stock: e.target.value } })}
                />
              </Field>
            )}
            <button
              type="button"
              className={`${btnGold} w-full`}
              disabled={
                saveProduct.isPending ||
                !productModal.form.nameAr.trim() ||
                !productModal.form.nameEn.trim() ||
                !(Number(productModal.form.price) >= 0) ||
                productModal.form.price === ""
              }
              onClick={() => saveProduct.mutate()}
            >
              {saveProduct.isPending ? "جارٍ الحفظ…" : "حفظ المنتج"}
            </button>
          </div>
        </Modal>
      )}

      {/* ---------- Raw item modal ---------- */}
      {itemForm && (
        <Modal label={itemForm.id ? "تعديل خامة" : "خامة جديدة"} onClose={() => setItemForm(null)}>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <Field label="اسم الخامة">
                <input
                  {...FIELDS.saveInventoryItem.name}
                  className={inputCls}
                  value={itemForm.name}
                  onChange={(e) => setItemForm({ ...itemForm, name: e.target.value })}
                />
              </Field>
              <Field label="الوحدة">
                <input
                  {...FIELDS.saveInventoryItem.unit}
                  className={inputCls}
                  placeholder="كجم، لتر، قطعة…"
                  value={itemForm.unit}
                  onChange={(e) => setItemForm({ ...itemForm, unit: e.target.value })}
                />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Field label="الحد الأدنى للتنبيه">
                <input
                  {...FIELDS.saveInventoryItem.minLevel}
                  className={inputCls}
                  inputMode="decimal"
                  value={itemForm.minLevel}
                  onChange={(e) => setItemForm({ ...itemForm, minLevel: e.target.value })}
                />
              </Field>
              <Field label="تكلفة الوحدة (جنيه)">
                <input
                  {...FIELDS.saveInventoryItem.costPerUnit}
                  className={inputCls}
                  inputMode="decimal"
                  value={itemForm.costPerUnit}
                  onChange={(e) => setItemForm({ ...itemForm, costPerUnit: e.target.value })}
                />
              </Field>
            </div>
            <Field label="تاريخ الصلاحية (اختياري — اللبن والحلويات)">
              <input type="date" aria-label="تاريخ صلاحية الخامة" className={inputCls} value={itemForm.expiry} onChange={(e) => setItemForm({ ...itemForm, expiry: e.target.value })} />
            </Field>
            <Field label="موبايل المورد (لطلب واتساب)">
              <input {...FIELDS.saveInventoryItem.supplierPhone} className={inputCls} inputMode="tel" placeholder="01xxxxxxxxx" value={itemForm.supplierPhone} onChange={(e) => setItemForm({ ...itemForm, supplierPhone: e.target.value })} />
            </Field>
            <button
              type="button"
              className={`${btnGold} w-full`}
              disabled={saveItem.isPending || !itemForm.name.trim() || !itemForm.unit.trim()}
              onClick={() => saveItem.mutate()}
            >
              {saveItem.isPending ? "جارٍ الحفظ…" : "حفظ الخامة"}
            </button>
          </div>
        </Modal>
      )}

      {/* ---------- Delete confirm ---------- */}
      {confirmDelete && (
        <Modal label="حذف منتج" onClose={() => setConfirmDelete(null)}>
          <p className="mb-4 text-sm">
            حذف «{confirmDelete.nameAr}» نهائيًا مع وصفته؟ الفواتير السابقة ستحتفظ ببياناتها كما هي.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-[var(--radius)] bg-[var(--danger)] px-4 py-2 font-bold text-white disabled:opacity-50"
              disabled={deleteProduct.isPending}
              onClick={() => deleteProduct.mutate(confirmDelete.id)}
            >
              نعم، احذف
            </button>
            <button type="button" className={btnGhost} onClick={() => setConfirmDelete(null)}>
              تراجع
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
