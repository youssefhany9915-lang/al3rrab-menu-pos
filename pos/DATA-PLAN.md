# Data Plan

## Context provenance
- `نظام كاشير زي ده https://vt.tiktok.com/ZSGxNtbr7/ نظام متكامل فيه خانه احط فيها الفلوس الي فالدرج و يحسبلي في عجز ولا لا و خانه تحسبلي الخامات و لو في عجز في الخامات و تنبيهات و كل حاجة` (verbatim user request: integrated POS with drawer-cash field + shortage calculation, raw-materials tracking with shortage detection, alerts)
- Menu items, categories and prices come from the user-supplied file `workspace/user/files/al3rrab-menu-final-v16-cc70757b.pdf` (AL3RRAB menu v16), read in full during planning: 11 sections (Breakfast, Hot Coffee, Iced Coffee, Hot Matcha, Iced Matcha, Hot Non-Coffee, Iced Non-Coffee, Mojito, Dessert, Soft) with ~86 items and EGP prices (e.g. Espresso 70, Turkish Coffee 50, Latte 105, Pistachio Latte 130, Matcha Latte 115, Lotus Croissant 75, Cookies 50, Water 15).
- Follow-up brief from parent agent: modules = POS orders, drawer/shift reconciliation, raw-material inventory with low-stock alerts, dashboard/alerts, reports; Arabic RTL classic bilingual, dark green/gold, AL3RRAB branding; persist everything.
- Raw-material starter catalog named in the brief itself (coffee beans, milk, cups, sugar, matcha, croissants) — seeded as an editable catalog with zero opening quantity; the cashier records real purchases/stock from the UI. No invented sales history: orders start empty.

## Tested sources
### AL3RRAB menu PDF (user-supplied file)
**Used by**: one-time seed of `menu_items` (name AR/EN, category, price) in the initial data migration
**Test command**: `muse.read ~/workspace/user/files/al3rrab-menu-final-v16-cc70757b.pdf`
**Sample output**: BREAKFAST — Salami Croissant 125, Lotus Croissant 75, Pistachio Croissant 75; HOT COFFEE — Espresso 70, Turkish Coffee 50, Latte 105, Spanish Latte 115, Filter Coffee 160/190 (seeded at 160, price editable); ICED COFFEE — Cold Brew 95, Ice Latte 105; MATCHA — Matcha Latte 115, Matcha Pistachio 140; MOJITO — Sunshine 85, Espresso Martini 110; DESSERT — Cookies 50, Mini Pancakes Nutella 65; SOFT — Soft Drink 50, Water 15.
**Processing**: items transcribed once into the seed; duplicates across sections (croissants listed under both Breakfast and Dessert) seeded once under Breakfast; every price/name stays editable in the UI (menu management inside the cashier screen).

## Long-term data behavior
- **Refresh policy**: none — all data is user-entered operational data stored in ctx.db; no external runtime fetches. Google Fonts is a static stylesheet only.
- **Growth**: orders, order lines, cash movements and stock movements append indefinitely; reports aggregate by day.
- **Ordering**: menu by category then name; orders newest first; movements newest first.
- **Time semantics**: timestamps stored as instants, rendered in Africa/Cairo; "today" = current Cairo calendar day; a shift runs from opening until closed, and expected cash counts only cash orders inside the open shift.

## Rejected approaches
- **Tried**: seeding sample/demo orders and stock quantities to make the dashboard look alive.
  **Why rejected**: the user never supplied sales or stock figures; inventing them would falsify his books. The system starts with the real menu, an editable raw-material catalog at zero, and empty orders — he opens the first shift himself.
- **Tried**: extracting the logo image from the PDF.
  **Why rejected**: the PDF's brand mark is vector/typographic; instead the UI uses a classic gold serif wordmark «العرّاب AL3RRAB» matching the menu's own typography.

## Customer ordering merged into the menu screen (2026-12-18)
- User: «العميل يطلب دي تربطها بالمنيو و شيلها ك خانه خلي العميل يطلب عادي ويظهرلي الاوردر» — the separate «العميل يطلب» mode/tab is removed. The بيع screen now has a «طلب عميل» toggle in the invoice panel: the customer picks from the same menu grid (staff recipe/out-of-stock buttons hidden in that mode), adds name/note/phone, and submits; the order is created with the existing `source: "self"` path (unpaid, prepStatus new) so it appears immediately in «الطلبات», the new-orders badge and the alerts bell, with a big pickup-number confirmation. `SelfOrder.tsx` deleted; no schema/server change.

## Light tile redesign + per-person PIN codes (2026-12-18)
- User rejected the dark classic look ("مش مبسط نهائي... الخطوط والشكل صعب") and sent a photo of the cafe's own till: light/white screen, huge colored category tiles, minimal text, side invoice. Redesign follows that photo: light theme, Cairo font only (no serif), category tiles first (colored, Arabic + English), tap → big item tiles with name + price only, invoice panel beside/below.
- Start screen is now a numeric PIN pad. New `staff_accounts` table (migration 0013): name, unique 4-digit PIN, role (manager/cashier/barista), active. Entering a code opens exactly that role's screens: manager = all + تقارير + الفريق; cashier = بيع + الدرج + الخامات; barista = الطلبات (queue/display only) + الخامات, no money figures. Manager manages codes/roles in the new «الفريق» tab (actions: listStaff, loginWithPin, saveStaff, deleteStaff; server refuses removing the last active manager; first-ever run creates the first manager from the start screen — no seeded credentials). Manager approval for big discounts / invoice cancellation now verifies any manager's own staff code instead of the old device-local shared PIN.

## Simplification + self-service expansion (2026-12-18)
- UI simplified to 4 tabs (بيع/الدرج/الخامات/تقارير), big touch targets, advanced options behind «المزيد».
- Self-service: customer self-order with pickup number, cashier queue (new/preparing/ready/done), payment status (cash/card/InstaPay at counter), big-number pickup display with star rating after pickup, alerts center (new orders, drawer shortage, low/out materials, expiry).
- Staff: editable recipes on order screen, «خلصت الخامة» out-of-stock, customer notes large on queue/display, shift attendance clock-in/out with live timer (no live money), overtime beyond 9h, lateness deduction vs scheduled start, handover notes, opening/closing checklists, one-tap WhatsApp supplier reorder, end-of-shift summary screen.
- Security (no instant external alerts): manager/cashier roles, manager PIN for invoice cancellation and large discounts (threshold editable, default 20%), append-only audit log, 3-minute auto-lock, daily backup export.
- Discount % quick buttons 5/10/15/20 + custom; customers with optional phone, points (1 per 10 EGP), history, opt-in WhatsApp offers sent only by explicit tap (wa.me links).
- Reports: best sellers by hour, expiry alerts (milk/desserts/raw), ratings, payroll (hourly/daily/monthly, preset example 6500/month, 9h/day, 26 days, daily 250, hourly ≈27.78, overtime, bonuses/deductions/advances/lateness, payslip, mark paid, CSV) — payroll/shift reports manager-only.
