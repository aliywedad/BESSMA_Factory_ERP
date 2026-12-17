# BESSMA: User guide and demo script

This guide explains every screen and button in the app and gives a full demo you can present. It goes with the tutorial videos, which have Arabic captions. Button names are given as they appear in the Arabic interface. The French interface has the same buttons in the same places.

- [1. The idea in one minute](#1-the-idea-in-one-minute)
- [2. The videos](#2-the-videos)
- [3. Demo accounts](#3-demo-accounts)
- [4. Words you need](#4-words-you-need)
- [5. Things that work the same on every screen](#5-things-that-work-the-same-on-every-screen)
- [6. Office screens, one by one](#6-office-screens-one-by-one)
- [7. Driver screens, one by one](#7-driver-screens-one-by-one)
- [8. The full demo, step by step, with the numbers to expect](#8-the-full-demo-step-by-step-with-the-numbers-to-expect)
- [9. Questions people usually ask](#9-questions-people-usually-ask)
- [10. Not built yet](#10-not-built-yet)

---

## 1. The idea in one minute

BESSMA follows goods and money through the whole business:

```
Buy materials → Produce → Warehouse → Load a lorry → Deliver to shops → Visit & collect → Unload → Finance → Dashboard
```

- **Every movement is recorded.** Every quantity that moves and every ouguiya paid or collected is written as its own entry, with who did it and when. Balances are never typed in by hand; they are calculated from those entries.
- **Goods left at a shop on consignment are not a sale.** The shop pays only for what it sells. The sale is recorded at the next visit, when the driver counts what was sold.
- **A wallet transfer (Bankily, Masrivi, Sedad) is "pending" until someone in the office checks it arrived.**
- **Stock can never go below zero.** The app refuses to load, sell or use more than exists.
- **Each person sees only what their role allows.** For example, drivers never see costs.

## 2. The videos

The videos are in `tutorial/videos/`. That folder is local only and is not pushed to GitHub. Each video also has an `.srt` subtitle file with the same Arabic captions, which you can edit or translate.

| File | What it shows | Length |
|---|---|---|
| `01-office-setup.mp4` | Sign in, switch language, tour of the menu, users (create, deactivate, reactivate), custom roles (create, add a member), products (create) | 7 min |
| `02-purchase-production.mp4` | Purchase paid in full and an unpaid purchase, date filter, production batch with yield and unit cost, stock by location, opening a lorry session and loading it | 6½ min |
| `03-driver-phone.mp4` | Driver on a phone: home, bottom bar and More sheet, lorry stock, new shop, cash sale, consignment, credit sale, shop visit with cash + Bankily, collection only | 7 min |
| `04-closing-dashboard.mp4` | End of day: unload the lorry, quarantine (release / dispose), confirm transfers, receive the driver's cash, expense, machine purchase, account statement, shops, audit log, dashboard, admin on a phone | 7 min |
| `BESSMA-tutorial-full.mp4` | All four parts joined; `chapters.txt` lists where each part starts (0:00, 7:09, 13:31, 20:25) | 27 min |

**To record them again** (for example after changing the app), run this from the project folder. It resets the **test** database, never your working one, then records:

```bash
pnpm tutorial:record
```

The scripts are in `tutorial/scenes/*.spec.ts`. Each caption is a plain line in those files, so you can reword it and record again.

## 3. Demo accounts

All accounts use the code **1234** (development only).

| Phone | Name | What they are |
|---|---|---|
| 22000002 | Mariem Ahmed | Super admin: everything, every factory. Used in videos 1, 2 and 4 |
| 22000003 | Mohamed Lemine | Admin, factory A, "Factory manager" role |
| 22000004 | Aicha Brahim | Admin, factory A, "Cashier" role |
| 22000001 | Sidi Mohamed | Admin, factories A and B, "Read only" |
| 33000001 | Ahmed Salem | Driver of lorry A1, allowed credit sales. Used in video 3 |
| 33000002 | Moussa Diallo | Driver of lorry A2 |
| 33000003 | Khadijetou Sy | Driver of lorry B1 (factory B) |

More detail is in [actors.md](actors.md).

## 4. Words you need

| Word (Arabic) | Meaning |
|---|---|
| **Session** (جولة) | One working day of one lorry. It is opened by the office; all loading, deliveries, sales and collections of that day belong to it. |
| **Consignment** (أمانة) | Goods left at a shop that still belong to the factory. The shop pays only for what it sells. |
| **Credit sale** (بيع بالآجل) | A sale where the shop pays later. It is revenue immediately, and the amount becomes the shop's debt. Only drivers with that permission can do it. |
| **Cash sale** (بيع نقدي) | A sale paid on the spot, in cash or by wallet. |
| **Visit** (زيارة) | The driver comes back to a shop and counts what was sold, returned and damaged. The sold quantity becomes a sale, and the shop pays. |
| **Collection** (تحصيل) | Money received from a shop. Cash goes into the driver's custody; wallet and bank transfers are pending until confirmed. |
| **Driver custody** (عهدة السائق / النقد لديك) | Cash the driver is carrying. It goes back to zero when the office receives it. |
| **Pending** (قيد التحقق) | A transfer the driver recorded but the office has not yet confirmed. It reduces the shop's debt right away, but only counts as company money after confirmation. |
| **Quarantine** (الحجر) | A separate stock place for returned goods until they are checked. Nothing in quarantine can be sold. |
| **Lot** (الدفعة) | A batch number with its expiry date. The app always uses the lot that expires first. |
| **Unit cost** (تكلفة الوحدة) | What one finished unit really cost: all materials used, divided by the good units produced. |
| **Inventory at cost** (المخزون بالتكلفة) | What the stock cost to make or buy. The value of goods at shops at selling price is shown separately. |
| **Receivables** (ذمم المحلات) | What shops owe the factory. |
| **Payables** (ذمم الموردين) | What the factory owes suppliers. |
| **Landed costs** (نقل وجمارك) | Freight, customs and other costs of a purchase. They are spread over its lines and become part of the material cost. |
| **Abnormal loss** (خسارة غير عادية) | Production waste caused by a breakdown or accident. It is recorded as an expense instead of being spread into the unit cost. |

## 5. Things that work the same on every screen

### Menu
- **Computer:** a menu on the side (right side in Arabic, left side in French). Your name, your role and **خروج** (Log out) are at the bottom.
- **Phone:** a bar at the bottom shows the 4 main pages. **المزيد** (More) opens a panel from the bottom with every page, the language switch and **خروج**.
- **← / →** (back arrow), top corner: appears on inner pages such as a shop, a visit or a session, and returns to the previous page.

### Top bar
- **Factory selector**, for users with several factories: **كل المصانع** (All factories) adds the factories together; picking one factory shows only its figures.
- **العربية / Français**: switches the language and the reading direction. The choice is saved for that user.

### Search card (above every list)
- **Search box:** searches on the server while you type: names, phone numbers, document numbers, references.
- **×** clears the search.
- **تصفية** (Filters) opens or closes the extra filters to save space; a small number on it shows how many filters are on.
- **Period**, on lists of operations: **24 ساعة** (default), **7 أيام**, **30 يومًا**, **كل التواريخ**, or exact **من** (From) / **إلى** (To) date and time. Lists only show the last 24 hours unless you ask for more.
- **مسح** (Reset): back to the defaults.
- Under the card: the active period and the number of results ("30+" means there are more; press **عرض المزيد** (Show more)).

### Lists
- **Computer:** a table with the action buttons at the end of each row.
- **Phone:** cards. Tap a card to see its details and buttons.

### Forms
- Forms open as a panel: on the side on a computer, full screen on a phone.
- **حفظ** (Save) or **تأكيد** (Confirm) records the operation; **إلغاء** (Cancel) or **×** closes without saving.
- Buttons stay grey until the form is valid. Mistakes such as a quantity above what is available turn red right away.
- Driver forms always show a **مراجعة** (Review) step before **تأكيد** (Confirm), then a receipt.
- Pressing Confirm twice, or retrying after a lost connection, never records the operation twice.

## 6. Office screens, one by one

### Dashboard (الرئيسية), video 4
- **Period:** what the figures cover. 24 hours by default; balances are shown as of the end of the period.
- **المبيعات** (Sales): real sales only, meaning cash sales, credit sales and what shops sold during visits. Consignment is not counted.
- **التحصيلات** (Collections): confirmed money received; pending transfers are shown under it.
- **الربح الإجمالي** (Gross profit): sales minus the cost of the goods sold.
- **الربح التشغيلي** (Operating profit): after expenses and stock losses, "before depreciation".
- **المصاريف** (Expenses), with stock losses under it.
- **ذمم المحلات** (Receivables), **الأرصدة المالية** (All money), **ذمم الموردين** (Payables).
- Every figure is clickable and opens the list it comes from.
- **Sales and collections chart:** hover or tap a point to see the numbers.
- **تنبيهات** (Alerts): overdue visits, transfers to confirm, open sessions, lots close to expiry, low stock. Each alert opens the right page.
- **Money breakdown:** cash boxes, wallets, bank, driver custody, plus pending transfers.
- **Inventory at cost by place:** materials, warehouse, lorries, shops, quarantine, plus the value of consignment at selling price and the fixed assets.
- **Factories table:** sales and production per factory (shown when there are several).

### Stock (المخزون), videos 2 and 4
- Buttons by place: **الكل** (all), **المخزن** (finished goods), **المواد الخام** (raw materials), **التغليف** (packaging), **الحجر** (quarantine), **الشاحنات** (lorries), **لدى المحلات** (at shops).
- Each line shows the product, place, lot, expiry, quantity and, if you may see costs, value and unit cost. An expired lot or one close to expiry is marked.
- **إعادة للبيع** (Release to sale), on factory quarantine lines: checked goods go back to the warehouse. The reason is optional.
- **إتلاف** (Dispose), on factory quarantine lines: destroys goods. The reason is required, and the cost is recorded as a stock loss.

- **مخزون افتتاحي** (Opening stock): for goods already on the shelf when you start using the app, or when you add a factory. Enter factory, date, and lines of product, quantity, unit and **تكلفة الوحدة** (cost per unit), plus lot and expiry for products that expire. The goods go to the right store (materials, packaging or finished goods) at that cost, and the value is recorded once against opening equity, the same way as a cash box's starting balance. Everyday arrivals are purchases, not opening stock. Needs stock (manage) and permission to see costs.

### Fleet (الأسطول), videos 2 and 4
- One card per lorry: driver, quantity on board, returns on board, session status.
- **فتح جولة** (Open session): starts the lorry's day. The lorry needs an assigned driver, and only one session can be open per lorry.
- Click the open session to see:
  - **تحميل** (Load): warehouse → lorry. Shows what's available; you cannot load more than exists.
  - **تفريغ** (Unload): lorry → warehouse. Tick **تفريغ المرتجعات إلى الحجر** to send returned goods to quarantine.
  - Figures: on the lorry, returns, cash held by the driver, collected (with pending).
  - **Session summary:** loaded, consigned, sold, sold at shops, returned, damaged.
  - The list of what is on the lorry, lot by lot.

### Finance (المالية), video 4
Buttons at the top:
- **استلام نقد السائق** (Receive driver cash): choose the driver (their balance is shown) and the cash box. You can't receive more than the driver holds.
- **مصروف** (Expense): category, amount, the account it is paid from, date, payee, reference, notes.
- **شراء آلة** (Buy a machine): records equipment as an asset, not an expense. Name, cost, account, date, serial number, supplier.

Tabs:
- **الحسابات** (Accounts):
  - Totals: pending transfers, receivables, payables, credit held for shops.
  - Then every cash box, wallet, bank and driver custody with its balance. Click one to open its **كشف الحساب** (Statement): opening balance, money in, money out and the balance after each entry. It shows 24 hours by default, or **كل التواريخ** (all dates).
- **تحويلات للتحقق** (Transfers to confirm): each wallet or bank payment recorded by drivers, with shop, reference and driver. Press **تأكيد** (Confirm) once you see the money arrived; it then counts in that wallet's balance.
- **المصاريف** (Expenses), with the date filter.
- **الأصول** (Assets).

No account can be spent below zero.

### Shops (المحلات), videos 3 and 4
- Filter buttons: **الكل** (All), **المستحقة** (Due), **متأخر** (Overdue), **اليوم** (Today), **لاحقًا** (Later), all based on the next visit date.
- Each shop shows its goods on consignment and what it owes; the phone icon calls it.
- **محل جديد** (New shop): every field is optional. A shop without a name gets a number like `#0006`. A warning appears if it looks like an existing shop.
- **Shop page:** goods held (and their value), amount owed, credit, next visit, unpaid invoices, latest operations.

### Purchases (المشتريات), video 2
- The list shows number, date, supplier, total, paid, remaining and status: **مدفوع بالكامل** (paid in full), **جزئي** (part paid) or **غير مدفوع** (unpaid).
- **شراء جديد** (New purchase):
  - Factory, date (today by default, never in the future), supplier, reference (the supplier's invoice number).
  - **Lines:** product, quantity, unit, price.
    - Units: buy by carton or bag, and the app converts (carton = 24 boxes). The unit shows its size in brackets, e.g. `case (24)`.
    - Products with an expiry also ask for a lot number and an expiry date.
    - **إضافة سطر** (Add line) adds a line; the bin icon removes one.
  - **نقل وجمارك** (Landed costs) and **التوزيع** (By value / By quantity): how those costs are spread over the lines.
  - **الدفع** (Payment): paid in full / part paid / unpaid, and the account it is paid from with its balance. Unpaid requires a supplier.
  - The **Save** button shows the total.

### Production (الإنتاج), video 2
- **دفعة إنتاج** (Production batch):
  - Factory, date, product made.
  - **المخطط** (Planned), **السليم** (Good), **التالف** (Rejected); the yield is shown right away.
  - **المواد المستعملة** (Materials used): each line shows what's available and turns red if you ask for more. A batch is refused completely if any material is missing.
  - **خسارة غير عادية** (Abnormal loss) with **السبب** (reason).
- The list shows yield, unit cost and lot. A new lot is created for the output, with its expiry from the product's shelf life.

### Products (المنتجات), video 1
- Type buttons: finished goods, raw material, packaging, consumables.
- Each product shows its type, base unit and other units, selling price, low-stock level and whether it has an expiry.
- **جديد** (New) opens the product form:
  - Type, Arabic name, French name, SKU, base unit.
  - Selling price (finished goods), low-stock level.
  - **الصلاحية** (Expiry), with the shelf life in days.
  - **وحدات التعبئة** (Package sizes): for example 1 carton = 24 pieces. Purchases can then be entered by the carton.
- **تعديل** (Edit): names, SKU, price, low-stock level, expiry and package sizes. The type and base unit stay fixed because stock is counted in them.
- **أرشفة / استعادة** (Archive / Restore): hides a product from new documents; its history stays.

### Settings (الإعدادات)
Every dropdown list in the app comes from here. Nothing is deleted: **أرشفة** (Archive) hides a record from new documents, and **استعادة** (Restore) brings it back. The status filter in the search card shows archived records.

Who can use it: the Super admin, or an admin whose role has **الإعدادات** (settings). An admin with purchasing (manage) sees only the suppliers.

| Section | What you set | Rules |
|---|---|---|
| **الوحدات** (Units) | Code (e.g. `kg`), Arabic and French name | A unit used by an active product can't be archived. |
| **الموردون** (Suppliers) | Name, phone, notes | Archived suppliers leave the purchase form. |
| **فئات المصاريف** (Expense categories) | Arabic and French name | Each category gets its own expense account (code 6xxx) automatically. |
| **الصناديق والحسابات** (Cash boxes and accounts) | Type: cash box (belongs to a factory), wallet (Bankily, Masrivi, Sedad…) or bank; names; opening balance | A new wallet appears at once as a payment method for drivers. The opening balance is the money already held on the day the account is added; it is entered once, against opening equity. An account can only be archived when its balance is zero and no transfer is waiting. |
| **المصانع** (Factories) | Code, Arabic and French name, location | Super admin only. A new factory gets its warehouses and a cash box automatically. It can't be archived while it holds stock or money or has an open session. |
| **الشاحنات** (Lorries) | Factory, code, plate, driver, status (in service / maintenance), notes | A driver drives one lorry at a time; picking them for another lorry frees the old one. The driver can't be changed while a session is open. **أرشفة** puts the lorry out of service; it must be empty. |

The other lists are fixed on purpose because the stock and accounting rules depend on them: product types, the three base roles, payment "cash", stock places and document statuses.

### Users (المستخدمون), video 1
- Filters: base role, status, custom role.
- **مستخدم جديد** (New user):
  - Name, phone (used to sign in).
  - Base role: **مدير عام** (Super admin), **إداري** (Admin) or **سائق** (Driver).
  - Language, factories, custom roles.
  - Code: digits only for drivers, a password for admins.
- **تعديل** (Edit): everything except the phone.
- **تغيير الرمز** (Change code): sets a new code for someone who forgot theirs.
- **إيقاف / تفعيل** (Deactivate / Activate): blocks or allows sign-in; history is kept. After 5 wrong codes an account locks itself for a while ("مقفل").
- You can only give permissions that you have yourself.

### Roles (الأدوار), video 1
- The ready-made roles are: Factory manager, Cashier, Read only, Driver, and Driver with credit sales. You can edit them or add more.
- **دور جديد** (New role):
  - Arabic and French names.
  - Account type: an admin role or a driver role, which have different permissions.
  - **Admin roles:** each section (users, audit log, purchasing, stock, production, distribution, sales, finance, reports) is set to **—** (hidden), **عرض** (view) or **إدارة** (manage).
  - **Admin extras:** see costs, approvals, change prices, settings, manage roles.
  - **Driver roles:** credit sale, change price, record expenses.
- **المستخدمون** (Members): search a user and **إضافة مستخدم** (Add), or **إزالة** (Remove). This takes effect immediately.
- **أرشفة / استعادة** (Archive / Restore): switches the role off for everyone who has it, or back on.

### Audit log (السجل), video 4
- Every action is listed with who, when, from which address, and the values before and after. Nobody can change or delete it.
- It uses the same search and 24-hour period as the other lists.

## 7. Driver screens, one by one

The driver's screens are all in video 3.

- **Home (الرئيسية):**
  - Lorry and today's session.
  - Units on the lorry (and returns on board).
  - **النقد لديك** (Cash you hold), with pending transfers under it.
  - Visits due today and overdue visits (in red).
  - Four shortcuts: **تسليم المنتجات** (Deliver), **تحصيل مبلغ** (Collect), **مخزوني** (My stock), **المحلات** (Shops).
  - The list of today's visits, with a call button.
  - If no session is open, the driver is told to ask the office.
- **Bottom bar:** Home, Shops, Visits, Stock, More.
- **المخزون (My stock):** what is on the lorry, lot by lot, with expiry warnings. There are no costs here.
- **المحلات / الزيارات (Shops / Visits):** same as the office list. Visits opens on the "due" filter.
- **Delivery (تسليم):**
  1. Pick a shop (search, or **+** to create one on the spot).
  2. Pick the type: **أمانة** (consignment), **بيع بالآجل** (credit, only if allowed) or **بيع نقدي** (cash sale).
  3. Enter quantities with **+ / −** or by typing. The maximum available is shown, and the price is shown; it can only be changed with the price permission.
  4. Consignment and credit ask for the **next visit date**. A cash sale asks for the payment, which can be split over several methods.
  5. **مراجعة** (Review), then **تأكيد** (Confirm), then a receipt with buttons to go to the shop, start a new delivery, or go home.
- **Visit (بدء الزيارة / تحصيل):**
  1. For each product the shop holds, enter **مباع** (sold), **مرتجع** (returned) and **تالف** (damaged). **يبقى** (remaining) updates as you type; more than the shop holds turns red and blocks you.
  2. **التحصيل** (Payment):
     - Choose the method (cash, Bankily, Masrivi, Sedad, bank) and the amount.
     - **طريقة أخرى** (Another method) splits the payment.
     - Transfers take an optional reference, and a note reminds the driver they stay pending.
  3. Next visit date, optional notes.
  4. **مراجعة** (Review) shows:
     - The counts table.
     - New sales.
     - What the shop owed before.
     - Each payment.
     - What it owes after (or its credit, if it overpaid).
  5. **تأكيد** (Confirm), then the receipt.
  6. If the shop holds no consignment, the button is **تحصيل** (Collect), which records a payment only.
- **Drafts:** if the phone closes in the middle of a delivery or visit, the form comes back as it was.

## 8. The full demo, step by step, with the numbers to expect

This is exactly what the videos do. Start from a fresh database (`pnpm db:reset`), with Cash box A at **100,000 MRU**.

| # | Who | Action | What you should see |
|---|---|---|---|
| 1 | Mariem | Users → New user: Brahim Vall, driver, factory A, code 1234. Deactivate, then activate | Status Active → Inactive → Active |
| 2 | Mariem | Roles → New role "Stock controller": stock = manage, production = view, reports = view, see costs. Members → add Sidi | 1 member |
| 3 | Mariem | Products → New: Lben 500ml, finished, unit "piece", price 30, low stock 50, expiry 7 days | New line in the list |
| 4 | Mariem | Purchases → 1000 L milk × 25 + 1000 boxes 1L × 3, paid in full from Cash box A | Total **28,000**, "paid in full"; Cash A **72,000** |
| 5 | Mariem | Purchases → 100 kg sugar × 40, unpaid | Due **4,000** → payables |
| 6 | Mariem | Production → Milk 1L: planned 1000, good 980, rejected 20, uses 1000 L milk + 1000 boxes | Yield **98%**, unit cost **28.57** |
| 7 | Mariem | Fleet → A1 → Open session → Load 150 Milk 1L | On lorry **150**; warehouse **830** |
| 8 | Ahmed (phone) | New shop "Boutique Salam" → Deliver → Cash sale 10, paid 500 cash | Receipt 500 |
| 9 | Ahmed | Deliver → Boutique Nour → Consignment 100 | Value 5,000 (not a sale) |
| 10 | Ahmed | Deliver → محل الأمل → Credit sale 10 | Shop owes **500** |
| 11 | Ahmed | Boutique Nour → Start visit: sold 80, returned 15 → remaining 5; 3,000 cash + 1,000 Bankily (ref BK-0001) | Owed after: **0**; 1,000 pending |
| 12 | Ahmed | محل الأمل → Collect 200 cash | Owes **300** |
| 13 | Ahmed | Home | On lorry **30**, returns **15**, cash held **3,700**, pending **1,000**. The session page shows collected from shops **4,200** (the 500 cash sale is in the driver's cash but is a sale, not a collection) |
| 14 | Mariem | Fleet → session → Unload 30, returns to quarantine | Lorry empty; quarantine **15** |
| 15 | Mariem | Stock → Quarantine → Release 10, Dispose 5 ("swollen boxes") | Warehouse **870**; loss **142.86** |
| 16 | Mariem | Finance → Transfers to confirm → Confirm BK-0001 | Bankily **1,000** |
| 17 | Mariem | Finance → Receive driver cash: Ahmed 3,700 → Cash box A | Custody **0**; Cash A **75,700** |
| 18 | Mariem | Finance → Expense: Fuel 500 from Cash A | Cash A **75,200** |
| 19 | Mariem | Finance → Buy machine: Small filling machine 15,000 from Cash A | Cash A **60,200**; assets **15,000** |
| 20 | Mariem | Dashboard (24 h, factory A or all) | See below |

**Dashboard after step 20:**

| Figure | Value | Why |
|---|---|---|
| Sales | 5,000.00 | 500 cash + 500 credit + 4,000 sold at Boutique Nour |
| Cost of sales | 2,857.13 | 100 units × 28.5714, rounded to the cent on each movement |
| Gross profit | 2,142.87 | 5,000 − 2,857.13 |
| Expenses | 500.00 | fuel; stock loss 142.86 shown under it |
| Operating profit | 1,500.01 | 2,142.87 − 500 − 142.86 (before depreciation) |
| Receivables | 300.00 | محل الأمل |
| Payables | 4,000.00 | sugar |
| All money | 61,200.00 | Cash A 60,200 + Bankily 1,000 |
| Inventory at cost | 29,000.01 | warehouse 870 units 24,857.15 + sugar 4,000 + 5 at Boutique Nour 142.86 |
| At shops (selling price) | 250.00 | 5 × 50 |
| Fixed assets | 15,000.00 | the machine |

Check: 61,200 + 300 + 29,000.01 + 15,000 − 4,000 = **101,500.01**, which is the opening 100,000 plus the 1,500.01 profit. The extra cent is rounding: each stock movement is valued to the cent, and the books stay exactly balanced.

## 9. Questions people usually ask

- **Why isn't the consignment in sales?** The shop hasn't bought it yet. It becomes a sale only when the driver records what was sold.
- **Why is the Bankily money not in the money total?** It's pending until someone in finance confirms it arrived. It already reduced the shop's debt.
- **Can a driver sell more than the lorry holds?** No. The quantity turns red and Confirm stays disabled, and the server refuses it too.
- **What if two people take the last stock at the same moment?** One succeeds; the other gets "الكمية غير متوفرة" (quantity not available).
- **Can someone change a recorded sale?** No. Recorded operations can't be edited or deleted. Corrections are made with a new operation, and everything is in the audit log.
- **Where is the profit after depreciation?** Depreciation isn't calculated yet, so the dashboard says "قبل الاستهلاك" (before depreciation).
- **Can the owner abroad see everything without touching anything?** Yes. Give them an admin account with the "Read only" role (like Sidi Mohamed).
- **Does it work on a phone browser?** Yes. Open `http://<computer IP>:5180` on the same Wi-Fi.

## 10. Not built yet

These are planned, but they aren't in the current version, so avoid promising them in a demo:

- **Closing a session** with a physical count and manager approval. Today the session stays open, and the "cash shortage becomes the driver's debt" rule isn't applied yet.
- **Paying an existing supplier debt.** Debts are recorded correctly but can't be paid from the app yet.
- **Credit notes**, for goods returned after a shop already paid, and **rejecting** a wallet transfer.
- **Recipes** (bill of materials), **transfers between factories**, **stock counts**.
- **Reports export** and **offline mode** for drivers.
