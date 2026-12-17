# 02 — Interface, wireframes and design system

## Design intent
A practical operations application, not a marketing website. Users should accomplish daily work without knowing accounting terminology. Use plain labels, fast search, keyboard-friendly tables and short guided mobile forms. Build responsive PWA with Arabic RTL and French LTR; language preference per user. Arabic is proposed default, confirm with client. Use semantic HTML and accessible components. Currency MRU, dates localized, Western digits by default unless client requests otherwise. No decorative gradients, giant headings, excessive cards or animations. Use neutral surfaces with restrained deep teal primary; this is a proposed palette, not client branding. Support light mode first; dark optional. Never rely on color alone for status.

### Design tokens
| Token | Value / behavior |
|---|---|
| Background | #F5F7F8 |
| Surface | #FFFFFF |
| Primary | #12665E |
| Primary hover | #0D514B |
| Text | #17252B |
| Muted | #586872 |
| Border | #DCE3E6 |
| Success | #166534 on pale green |
| Warning | #92400E on pale amber |
| Danger | #B42318 on pale red |
| Info | #1D4ED8 on pale blue |
| Typography | Noto Sans Arabic / system sans, self-host permitted font assets; 14–16px body, 20–24px headings, 26–32px key metric |
| Spacing | 4, 8, 12, 16, 24, 32px |
| Radius | 8px inputs, 12px cards, 16px dialogs |
| Touch targets | at least 44x44 CSS px |
| Icons | Lucide, always label important actions |
| Numbers | tabular numerals; use consistent locale separators and visible unit/currency |

Check text contrast WCAG AA, focus rings, reduced motion, RTL logical CSS properties, keyboard access, screen reader labels, errors associated with fields. Test on iPhone Safari and low-end Android Chrome. No horizontal page overflow at 360px. Desktop dense tables may scroll in their own container; mobile use stacked record cards. Use sticky mobile action footer above safe area; avoid covering fields with keyboard. Use skeletons for loading, explicit empty states, inline retry, actionable errors, unsaved-draft warning, and no false success before sync.

## Navigation and information architecture
Desktop: left sidebar in LTR, right sidebar RTL; top bar factory selector, date filter when relevant, notifications, language and account. Owner: Overview, stock, production, distribution, shops, finance, reports (all read-only). Local admin: Overview, purchases, inventory, production, fleet, shops, finance, reports, settings. Driver mobile bottom nav: Home, Shops, Visits, Stock, More. Primary actions visible on home. Admin mobile use compact navigation drawer, same functionality adapted to touch. Preserve selected filters when drilling down/back. All screens show factory scope and date where meaningful.

## Owner dashboard — لوحة التحكم
Desktop wireframe (all numbers illustrative, never seed them as real values):
```
+--------------------------------------------------------------------------+
| BESSMA | Company Overview   [All factories v] [This month v] [Export]  |
+----------------+---------------------------------------------------------+
| Overview       | Revenue        Collections       Operating expenses    |
| Purchases      | 850,000 MRU    650,000 MRU       180,000 MRU           |
| Inventory      |---------------------------------------------------------|
| Production     | COGS           Operating profit   Receivables          |
| Fleet          | 550,000 MRU    120,000 MRU        200,000 MRU           |
| Shops          |---------------------------------------------------------|
| Finance        | Financial balances 470,000 MRU | Payables [amount]     |
| Reports        |---------------------------------------------------------|
|                | Sales & collections trend      | Account balances      |
|                |     /\       /\                | Cash        [amount]   |
|                | ___/  \_____/  \__             | Bankily     [amount]   |
|                | Revenue ---- Collections ....  | Masrivi     [amount]   |
|                |---------------------------------------------------------|
|                | INVENTORY VALUE AT COST         | ACTIONS / ALERTS       |
|                | Raw materials    450,000       | Overdue shop visits   |
|                | Finished goods   320,000       | Expiring stock        |
|                | At shops         280,000       | Unclosed lorries      |
|                | In lorries        95,000       | Payment verification  |
|                | Total          1,145,000       | Stock discrepancies   |
|                |---------------------------------------------------------|
|                | Factories: production | revenue | profit | stock       |
+----------------+---------------------------------------------------------+
```
Profit example assumes no additional depreciation/tax adjustments. Show label and cost coverage; don't equate collections with sales. Every KPI clickable to filtered underlying report. Balance tiles are as-of end date; revenue/expenses are period flows. Stock location categories are mutually exclusive, with in-transit/quarantine/WIP added when nonzero. Separate consigned potential sales value from cost. Trend chart uses daily/weekly buckets appropriate to interval, tooltip with date and series values, accessible data table. Show comparison only if comparable period exists. Additional cards: finished units by SKU, yield, waste, top shops by sales/overdue balance, lorries with reconciliation variance. Mobile: factory/date selectors, two-column KPI grid, vertically stacked charts, alerts, factory summaries. Owner sees no edit buttons.

## Local admin dashboard
Operational priority: today's production, available finished stock, lorries loaded/returned, outstanding driver handovers, overdue shops, unverified payments, low stock and expiring batches. Quick actions: New purchase, New batch, Load lorry, Record expense, Receive driver settlement. Display only authorized factories. Dashboard cards link to source records. Add factory comparison only when scope allows.

## Core admin screens
### Purchases / raw stock
```
Purchases                         [+ New purchase] [Import]
[Factory v] [Supplier v] [Date range] [Status v] [Search]
Date | Supplier | Invoice | Received | Total MRU | Paid | Due | Status
...
New purchase
Factory [A]  Warehouse [Raw]  Supplier [search/create]  Date [today]
Material       Qty    Unit    Unit cost    Lot/expiry     Total
[Milk     v]   [2000] [L v]   [25]         [optional]     50,000
[Carton   v]   [1000] [pcs]   [3]          [optional]      3,000
[+ Add row] [Paste rows / import]          Freight [ ]   Total 53,000
Payment [Unpaid / Paid / Partial]  Account [if paid] Amount [ ]
[Save draft]                                     [Review & post]
```
Catalog screen supports inline multi-row creation and editable units, with no mandatory unrelated fields. Stock page tabs Raw / Packaging / Finished / Lorries / Shops / Quarantine / Transit, filter by SKU/lot. Table: product, location, quantity/unit, unit cost, total value, expiry, status. Driver does not see costs. Product detail movement history, batches, transfers, counts. Stock adjustment wizard shows before/after and reason. Stock count supports bulk lines and discrepancy review. Purchases support partial receipt/payment and source document attachments.

### Production
```
New production batch          Factory [A]  Date [today]
Output [Milk 1L v]  Recipe [v3 / manual]  Planned [1000 pcs]
INPUT MATERIALS       EXPECTED     ACTUAL       LOT       COST
Milk                  1000 L       [1000]       [v]       25,000
1L carton             1000 pcs     [1000]       [v]        3,000
[+ Material]                     Total input cost         28,000
OUTPUT: Good [980 pcs] Rejects [20]  Batch [auto] Expiry [date]
Waste details [expand]  Reason [optional / required for variance]
Preview: yield 98% | cost per good unit 28.57 MRU
[Save draft]                                     [Review & post]
```
Expected fields optional in manual mode; do not block when no recipe. Show stock availability and lot choices with expiry. Highlight shortage before posting. Batch detail displays input/output movements and traceability. Recipe editor: version history, output SKU, target yield, multi-row components, base units, effective date; changing recipe never modifies past production.

### Fleet / dispatch
```
Lorry 01 | Driver: Ahmed | Factory A | Session OPEN
Stock: 1,000 loaded / 150 sold / 650 consigned / 20 damaged / 180 remaining
[Load more] [View movements] [Close session]
SKU | Opening | Loaded | Sold | Consigned | Returned | Waste | Expected | Count
Cash: collected | expenses approved | handed over | pending custody
Close: enter actual count and cash; review discrepancy; confirm handover.
```
Fleet list status, assigned driver, plate, factory, inventory and current session. Dispatch form multi-row SKU/lot selection, available warehouse quantity, destination lorry, confirmation. Closing preview must account for returns/unloads and opening stock; example summary only fits simple session. Manager sees pending approvals and discrepancies. Driver assignment history is separate.

### Shops / settlements
Shop list search, filter route/driver, visit due and open balances. Each row shows display name, optional phone/location, next visit, consignment quantity/value, receivable separately. Detail tabs: Overview, Stock at shop, Sales & debt, Payments, Deliveries/returns, Visits. Print/share statement with only customer-relevant data (no internal cost). Quick creation: name, phone, owner, location text, notes all optional; auto ID. Do not demand GPS or email.
```
SHOP #0042                      Next visit [Today]
At shop: 100 cartons | Potential value: 5,000 MRU
Existing receivable: 0 MRU
[Start visit] [New delivery] [Collect only] [History]

VISIT / SETTLEMENT
SKU        Previously held    Sold     Returned    Damaged    Remaining
Milk 1L    100                [80]     [15]        [0]        5
New confirmed sales: 4,000 MRU    Receivable before collection: 4,000
COLLECTIONS
Cash (driver custody) [3000]  Bankily [1000]  [+ method]
Remaining receivable: 0 MRU | Still on consignment: 5 cartons
New delivery [optional] | Next visit [today + 7 days] | Notes [ ]
[Save draft]                                        [Review & confirm]
```
Review screen states quantity changes and account destinations; split payment lines with account, amount, optional reference. No silent guessing of sold/returned quantities. Collect-only can apply to existing debt. If no payment, require no fake amount. Separate sold-goods return/credit note flow. Use explicit terms for inventory vs debt: بضاعة لدى المحل / مبالغ مستحقة. Display payment pending verification separately. Schedule date editable.

### Finance
Accounts page cards: current balance by cashbox/wallet/bank/driver custody; drill to statement. Actions: receipt, supplier payment, expense, transfer, cash handover, machine acquisition, adjustment (permission). Expense form: category, amount, date, factory, account or unpaid, optional payee/receipt/note. Transfer form requires different source/destination; both sides posted atomically. Asset list separate from operating expenses. Financial reports include revenue, COGS, gross profit, operating expenses, operating profit, collections, cash flow, receivable/payable aging. Filter/print/export. No editing totals directly.

### Settings
Company/factories/warehouses; users and permissions; products/units/recipes; pricing; expense categories; accounts; suppliers; fleet/assignments; visit defaults; audit logs; opening balances and import. Factory creation wizard: name, optional location, create default warehouses, assign admins, choose shared accounts or add new. Archive rather than delete referenced records.

## Driver mobile PWA — most important usability surface
```
+----------------------------------+
| Hello Ahmed   Lorry 01   [sync]   |
| Today / اليوم                     |
| 180 units on lorry                |
| Cash held: 3,000 MRU               |
| 6 visits due | 2 overdue          |
+----------------+-----------------+
| My stock       | My shops        |
| مخزوني          | المحلات          |
+----------------+-----------------+
| New delivery   | Collect payment |
| تسليم المنتجات  | تحصيل مبلغ       |
+----------------+-----------------+
| Returns        | Today's visits  |
| المرتجعات       | زيارات اليوم     |
+----------------+-----------------+
| Home | Shops | Visits | Stock | More |
+----------------------------------+
```
Driver's stock: SKU, lot/expiry, available quantity, no cost. Delivery: select shop or quick create, choose consignment/direct/credit if allowed, add product rows with large numeric inputs and max available, price default, visit date default +7, review then confirm. Direct sale shows payment method and amount. For visits, display prior goods and debts, enter sold/returned/damaged quantities and payment, schedule next visit. Support simple back navigation preserving draft. Today list: overdue first, then due, then upcoming; search and tap to call if phone exists. More: session close request, expense submission if permitted, history, language, install help, logout. Show sync state and pending count prominently. Avoid modal stacks; use full-screen mobile forms with sticky submit. Successful posting shows receipt/summary and one-click next operation. Driver must not need desktop for routine work.

## Claude / coding-agent design instruction
Read all four specs before editing. Inspect existing repo and dependencies; reuse existing patterns if present. For a new app propose React + TypeScript + Vite PWA, Tailwind CSS, shadcn/ui (Radix primitives) and Lucide, with RTL-aware layout. These are proposed choices, not locked; confirm versions and compatibility. Create tokens and reusable components before page proliferation: AppShell, FactorySelector, DateRange, MetricCard, FilterBar, DataTable, MobileRecordCard, StatusLabel, MoneyInput, QuantityUnitInput, ProductLotPicker, MultiRowEditor, PaymentSplit, ReviewSheet, SyncIndicator, EmptyState, ErrorState and AuditTimeline. Build clickable UI with realistic fictional fixtures only in development; never hardcode dashboard values in production. Implement complete workflows against real APIs and loading/error/empty states. Generate no image-only mockups in place of actual UI. Use the wireframes as information hierarchy, not rigid pixel layouts. Validate desktop 1440px, tablet 768px, mobile 390px and 360px, both RTL/LTR. Capture screenshots of each core flow for review; check overflow, touch targets, focus, Arabic clipping, and legibility. Do not invent additional features or alter accounting rules without documenting the decision. First deliver a design-system page and owner/driver prototypes, then implement vertical slices with tests. Keep dependencies minimal; use real accessible controls rather than custom dropdowns where possible.
