DROP TABLE IF EXISTS entries;
--> statement-breakpoint
DROP TABLE IF EXISTS entry_details;
--> statement-breakpoint
CREATE TABLE menu_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name_ar TEXT NOT NULL,
  name_en TEXT NOT NULL,
  category TEXT NOT NULL,
  price REAL NOT NULL,
  code TEXT NOT NULL DEFAULT '',
  stock_qty REAL,
  active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE TABLE orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  number INTEGER NOT NULL,
  order_type TEXT NOT NULL DEFAULT 'takeaway',
  subtotal REAL NOT NULL,
  discount REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL,
  payment_method TEXT NOT NULL DEFAULT 'cash',
  paid_amount REAL,
  change_due REAL,
  status TEXT NOT NULL DEFAULT 'completed',
  cashier TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE order_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL,
  menu_item_id INTEGER,
  name_ar TEXT NOT NULL,
  name_en TEXT NOT NULL,
  unit_price REAL NOT NULL,
  qty INTEGER NOT NULL,
  category TEXT NOT NULL DEFAULT ''
);
--> statement-breakpoint
CREATE TABLE shifts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  opened_at INTEGER NOT NULL,
  closed_at INTEGER,
  opening_float REAL NOT NULL DEFAULT 0,
  counted_cash REAL,
  status TEXT NOT NULL DEFAULT 'open'
);
--> statement-breakpoint
CREATE TABLE cash_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  shift_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  amount REAL NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE inventory_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  unit TEXT NOT NULL,
  qty REAL NOT NULL DEFAULT 0,
  min_level REAL NOT NULL DEFAULT 0,
  cost_per_unit REAL NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);
--> statement-breakpoint
CREATE TABLE stock_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  inventory_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  qty_delta REAL NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  order_id INTEGER,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE recipes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  menu_item_id INTEGER NOT NULL,
  inventory_id INTEGER NOT NULL,
  qty_per_unit REAL NOT NULL
);
--> statement-breakpoint
INSERT INTO menu_items (name_ar, name_en, category, price, sort_order) VALUES
('كرواسون سلامي', 'Salami Croissant', 'breakfast', 125, 1),
('كرواسون شوكولاتة بيضاء وفراولة', 'White Chocolate & Strawberry Croissant', 'breakfast', 75, 2),
('كرواسون دجاج رانش', 'Chicken Ranch Croissant', 'breakfast', 125, 3),
('كرواسون لوتس', 'Lotus Croissant', 'breakfast', 75, 4),
('كرواسون ميكس جبن', 'Mix Cheese Croissant', 'breakfast', 125, 5),
('كرواسون فستق', 'Pistachio Croissant', 'breakfast', 75, 6),
('كرواسون نوتيلا وموز', 'Nutella & Banana Croissant', 'breakfast', 75, 7),
('قهوة فلتر', 'Filter Coffee', 'hot-coffee', 160, 1),
('كابتشينو / فلات وايت', 'Cappuccino / Flat White', 'hot-coffee', 90, 2),
('لاتيه فستق', 'Pistachio Latte', 'hot-coffee', 130, 3),
('إسبريسو', 'Espresso', 'hot-coffee', 70, 4),
('لاتيه إسباني', 'Spanish Latte', 'hot-coffee', 115, 5),
('قهوة فرنسية', 'French Coffee', 'hot-coffee', 75, 6),
('جيرسي', 'Jersey', 'hot-coffee', 115, 7),
('كورتادو', 'Cortado', 'hot-coffee', 80, 8),
('موكا', 'Mocha', 'hot-coffee', 115, 9),
('قهوة فرنسية بالنكهات', 'Flavoured French Coffee', 'hot-coffee', 85, 10),
('لاتيه', 'Latte', 'hot-coffee', 105, 11),
('أمريكانو', 'Americano', 'hot-coffee', 85, 12),
('قهوة تركية', 'Turkish Coffee', 'hot-coffee', 50, 13),
('لاتيه فستق مثلج', 'Ice Pistachio Latte', 'iced-coffee', 130, 1),
('أمريكانو مثلج', 'Ice Americano', 'iced-coffee', 85, 2),
('لاتيه أزرق مثلج', 'Blue Ice Latte', 'iced-coffee', 115, 3),
('كولد برو', 'Cold Brew', 'iced-coffee', 95, 4),
('لاتيه وردي مثلج', 'Pink Ice Latte', 'iced-coffee', 115, 5),
('لاتيه لوتس مثلج', 'Ice Lotus Latte', 'iced-coffee', 105, 6),
('موكا مثلجة', 'Ice Mocha', 'iced-coffee', 115, 7),
('لاتيه مثلج', 'Ice Latte', 'iced-coffee', 105, 8),
('لاتيه جيرسي مثلج', 'Ice Jersey Latte', 'iced-coffee', 115, 9),
('لاتيه كراميل مثلج', 'Ice Caramel Latte', 'iced-coffee', 115, 10),
('لاتيه إسباني مثلج', 'Ice Spanish Latte', 'iced-coffee', 115, 11),
('ماتشا فستق', 'Matcha Pistachio', 'hot-matcha', 140, 1),
('لاتيه ماتشا', 'Matcha Latte', 'hot-matcha', 115, 2),
('لاتيه ماتشا إسباني', 'Matcha Spanish Latte', 'hot-matcha', 135, 3),
('ماتشا فانيليا', 'Matcha Vanilla', 'hot-matcha', 130, 4),
('ماتشا جوز هند', 'Matcha Coconut', 'hot-matcha', 130, 5),
('ماتشا فستق مثلجة', 'Iced Matcha Pistachio', 'iced-matcha', 140, 1),
('ماتشا مثلجة', 'Ice Matcha', 'iced-matcha', 115, 2),
('ماتشا مانجو', 'Matcha Mango', 'iced-matcha', 135, 3),
('ماتشا إسبانية مثلجة', 'Matcha Spanish', 'iced-matcha', 135, 4),
('ماتشا توت أزرق', 'Matcha Blueberry', 'iced-matcha', 135, 5),
('ماتشا فراولة', 'Matcha Strawberry', 'iced-matcha', 135, 6),
('شوكولاتة ساخنة بالنكهات', 'Hot Chocolate Flavors', 'hot-drinks', 125, 1),
('شاي أحمر / أخضر', 'Red / Green Tea', 'hot-drinks', 45, 2),
('شوكولاتة ساخنة', 'Hot Chocolate', 'hot-drinks', 110, 3),
('أعشاب الطاقة', 'Energy Herbs', 'hot-drinks', 60, 4),
('سيدر ساخن', 'Hot Cider', 'hot-drinks', 90, 5),
('أعشاب الاسترخاء', 'Relaxation Herbs', 'hot-drinks', 60, 6),
('ميكس بيري', 'Mix Berry', 'iced-drinks', 120, 1),
('كركديه مثلج', 'Ice Hibiscus', 'iced-drinks', 90, 2),
('شوكولاتة مثلجة', 'Ice Chocolate', 'iced-drinks', 110, 3),
('شاي مثلج بالنكهات', 'Ice Tea Flavors', 'iced-drinks', 105, 4),
('إسبريسو مارتيني', 'Espresso Martini', 'mojito', 110, 1),
('صن شاين', 'Sunshine', 'mojito', 85, 2),
('كوكونت بيري', 'Coconut Berry', 'mojito', 95, 3),
('بلو كراش', 'Blue Crush', 'mojito', 85, 4),
('مانجو باشن', 'Mango Passion', 'mojito', 95, 5),
('سكوتش منت', 'Scotch Mint', 'mojito', 85, 6),
('آيلاند باشن', 'Island Passion', 'mojito', 95, 7),
('أبل فيز', 'Apple Fizz', 'mojito', 90, 8),
('بلو أوشن', 'Blue Ocean', 'mojito', 95, 9),
('باين بوب', 'Pinepop', 'mojito', 95, 10),
('فراولة', 'Strawberry', 'mojito', 95, 11),
('جولدن بيتش', 'Golden Peach', 'mojito', 95, 12),
('ميني بان كيك صوص ميكس', 'Mini Pancakes Mix Sauce', 'dessert', 95, 1),
('كوكيز', 'Cookies', 'dessert', 50, 2),
('ميني بان كيك فستق', 'Mini Pancakes Pistachio', 'dessert', 85, 3),
('كوكيز بالنكهات', 'Flavor Cookies', 'dessert', 65, 4),
('ميني بان كيك كراميل', 'Mini Pancakes Caramel', 'dessert', 65, 5),
('ميني بان كيك لوتس', 'Mini Pancakes Lotus', 'dessert', 65, 6),
('ميني بان كيك نوتيلا', 'Mini Pancakes Nutella', 'dessert', 65, 7),
('مشروب غازي', 'Soft Drink', 'soft', 50, 1),
('مياه', 'Water', 'soft', 15, 2);
--> statement-breakpoint
UPDATE menu_items SET code = 'AL3-' || printf('%03d', id);
--> statement-breakpoint
INSERT INTO inventory_items (name, unit, qty, min_level, cost_per_unit) VALUES
('بن قهوة', 'كجم', 0, 2, 0),
('حليب', 'لتر', 0, 5, 0),
('أكواب', 'قطعة', 0, 100, 0),
('أغطية أكواب', 'قطعة', 0, 100, 0),
('سكر', 'كجم', 0, 2, 0),
('ماتشا', 'جم', 0, 200, 0),
('كرواسون', 'قطعة', 0, 10, 0),
('نوتيلا', 'كجم', 0, 1, 0),
('صوص لوتس', 'كجم', 0, 1, 0),
('صوص كراميل', 'كجم', 0, 1, 0),
('كريمة فستق', 'كجم', 0, 1, 0),
('شوكولاتة', 'كجم', 0, 1, 0),
('حليب مكثف', 'علبة', 0, 6, 0),
('مياه معدنية', 'زجاجة', 0, 24, 0),
('مشروبات غازية', 'علبة', 0, 24, 0),
('شاي', 'جم', 0, 100, 0),
('مناديل', 'علبة', 0, 5, 0),
('شفاطات', 'قطعة', 0, 100, 0);
--> statement-breakpoint
INSERT INTO recipes (menu_item_id, inventory_id, qty_per_unit)
SELECT m.id, i.id, v.qty FROM menu_items m JOIN inventory_items i ON i.name = v.inv
JOIN (SELECT 'Espresso' AS en, 'بن قهوة' AS inv, 0.018 AS qty UNION ALL SELECT 'Espresso','أكواب',1
UNION ALL SELECT 'Latte','بن قهوة',0.018 UNION ALL SELECT 'Latte','حليب',0.2 UNION ALL SELECT 'Latte','أكواب',1
UNION ALL SELECT 'Cappuccino / Flat White','بن قهوة',0.018 UNION ALL SELECT 'Cappuccino / Flat White','حليب',0.15 UNION ALL SELECT 'Cappuccino / Flat White','أكواب',1
UNION ALL SELECT 'Americano','بن قهوة',0.018 UNION ALL SELECT 'Americano','أكواب',1
UNION ALL SELECT 'Turkish Coffee','بن قهوة',0.012 UNION ALL SELECT 'Turkish Coffee','سكر',0.005
UNION ALL SELECT 'Mocha','بن قهوة',0.018 UNION ALL SELECT 'Mocha','حليب',0.18 UNION ALL SELECT 'Mocha','شوكولاتة',0.02 UNION ALL SELECT 'Mocha','أكواب',1
UNION ALL SELECT 'Spanish Latte','بن قهوة',0.018 UNION ALL SELECT 'Spanish Latte','حليب',0.18 UNION ALL SELECT 'Spanish Latte','حليب مكثف',0.2 UNION ALL SELECT 'Spanish Latte','أكواب',1
UNION ALL SELECT 'Ice Latte','بن قهوة',0.018 UNION ALL SELECT 'Ice Latte','حليب',0.2 UNION ALL SELECT 'Ice Latte','أكواب',1 UNION ALL SELECT 'Ice Latte','أغطية أكواب',1
UNION ALL SELECT 'Matcha Latte','ماتشا',3 UNION ALL SELECT 'Matcha Latte','حليب',0.2 UNION ALL SELECT 'Matcha Latte','أكواب',1
UNION ALL SELECT 'Ice Matcha','ماتشا',3 UNION ALL SELECT 'Ice Matcha','حليب',0.2 UNION ALL SELECT 'Ice Matcha','أكواب',1 UNION ALL SELECT 'Ice Matcha','أغطية أكواب',1
UNION ALL SELECT 'Lotus Croissant','كرواسون',1 UNION ALL SELECT 'Lotus Croissant','صوص لوتس',0.03
UNION ALL SELECT 'Nutella & Banana Croissant','كرواسون',1 UNION ALL SELECT 'Nutella & Banana Croissant','نوتيلا',0.03
UNION ALL SELECT 'Hot Chocolate','شوكولاتة',0.03 UNION ALL SELECT 'Hot Chocolate','حليب',0.2 UNION ALL SELECT 'Hot Chocolate','أكواب',1
UNION ALL SELECT 'Water','مياه معدنية',1
UNION ALL SELECT 'Soft Drink','مشروبات غازية',1) v ON v.en = m.name_en;
