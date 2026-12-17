# BESSMA Factory ERP — Implementation plan

Status: **M0 done 2026-12-12, M1 vertical slice done 2026-12-16** (see DEVELOPMENT.md and §10). Decisions D1, D3, D4, D5 confirmed; other defaults in §9 stand unless changed.
Sources: `README.md`, `01`–`04` spec files, plus the project UI rules (§6.1).

---

## 1. How the business fits together

```
Supplier ──purchase/receipt──▶ RAW / PACKAGING stock (cost layers)        AP (supplier payable)
                                   │  production batch (atomic)
                                   ▼
                           FINISHED warehouse (new lot + cost layer)
                                   │  load (transfer, no GL)
                                   ▼
                              LORRY stock  ◀── unload / shop returns
                    ┌──────────────┼───────────────────┐
           consignment│ (transfer)  │ direct / credit   │ damage
                    ▼              ▼ (sale)            ▼
         SHOP_CONSIGNMENT     revenue + COGS       QUARANTINE ─▶ resale (transfer) / disposal (loss)
                    │ visit: sold → invoice (revenue + COGS + AR)
                    │        returned → QUARANTINE (transfer)
                    ▼
               Payments ──▶ driver custody / wallet (pending) / bank
                    │ handover: custody → factory cash (transfer, no P&L)
                    ▼
            Journal ─▶ accounts, AR/AP, P&L ─▶ owner dashboard (read-only, all factories)
```

Key couplings that drive the design:

| Link | Consequence |
|---|---|
| Purchasing → inventory | Stock only increases on **receipt**; landed costs become part of the cost layer, allocated once. |
| Inventory → production | Batch consumes specific lots/layers and creates one finished lot whose cost = consumed cost (+ approved overhead). Lineage stored for recall. |
| Production → distribution | Finished lot + layer travel unchanged through lorry, shop, quarantine. Cost never re-computed on transfer. |
| Distribution → finance | Only a **sale event** (direct, credit, or confirmed consignment sale) creates revenue/COGS/AR. Consignment delivery and returns are transfers. |
| Collections → finance | Money lands in driver custody or a pending-verification wallet, never directly in factory cash. |
| Everything → reporting | Reports read projections built from append-only stock movements and journal lines; no stored totals are editable. |

---

## 2. Stack

| Layer | Choice | Why |
|---|---|---|
| Monorepo | pnpm workspaces | Node 22 + pnpm 10 already installed |
| API | Fastify 5 + TypeScript, zod schemas | Spec proposal; light, typed |
| DB access | Kysely (typed SQL) + `pg` | Needs explicit `SELECT … FOR UPDATE`, NUMERIC strings, raw control over transactions — an ORM gets in the way |
| Money/qty math | `decimal.js` in a shared package | NUMERIC(20,6)/(20,8)/(20,2); no JS floats in posting |
| DB | PostgreSQL 17 (Docker), `pg_trgm` + `unaccent` | Server-side search |
| Auth | Server session table + HttpOnly SameSite cookie, Argon2id (`@node-rs/argon2`) | Spec §security |
| Web | React 19 + Vite + TypeScript, Tailwind CSS v4, shadcn/ui (Radix), Lucide, TanStack Query, React Router | Spec proposal |
| i18n | i18next; `ar` (RTL, default) and `fr` (LTR); per-user preference | Spec |
| PWA | vite-plugin-pwa (app shell only); IndexedDB queue in phase 7 | Spec |
| Tests | Vitest (unit), Vitest + real Postgres via docker compose (integration, concurrency), Playwright (E2E, 360/390/768/1440, ar+fr) | Spec §tests |
| Deploy | Docker Compose: traefik, web (static via caddy/nginx), api, postgres, backup worker | Spec §deployment |

Layout:
```
apps/api/            Fastify app, modules/{identity,catalog,purchasing,inventory,manufacturing,fleet,sales,finance,reporting,audit,sync}
apps/api/src/posting/   the posting engine (§4) — the only code allowed to write stock/journal rows
apps/web/            React PWA
packages/shared/     zod DTOs, enums, permission keys, decimal helpers, date helpers (Africa/Nouakchott)
db/migrations/       versioned SQL migrations
db/seed/             deterministic dev seed (matches actors.md)
e2e/                 Playwright
infra/               compose files, traefik, backup/restore scripts, runbook
```

---

## 3. Data model (summary)

All tenant tables carry `company_id`; factory-bound rows carry `factory_id`. UUIDv7 keys. Document numbers unique per company+type+year (`PUR-2026-000123`). Common columns: `created_at, created_by, updated_at, version, status`; master data has `archived_at`. Posted rows are never updated except projection tables.

**Identity**: company, factory, user (phone, pin_hash, password_hash, locale, disabled_at), role, permission, user_role, user_factory, session, login_attempt.

**Catalog**: unit, product (type RAW/PACKAGING/FINISHED/CONSUMABLE, sku, barcode, name_ar, name_fr, base_unit_id, tracks_lot, tracks_expiry, low_stock_threshold, default_price, pack_size), product_unit (unit_id, numerator, denominator — exact rational conversion), recipe (output_product_id, version, target_qty, effective_from), recipe_line.

**Parties**: supplier, shop (code `#0042`, optional name/owner/phone/location_text, visit_interval_days=7, normalized search text), shop_assignment (driver/route, valid_from/to).

**Locations**: stock_location (type RAW/PACKAGING/FINISHED/LORRY/SHOP_CONSIGNMENT/QUARANTINE/TRANSIT/WIP, factory_id, lorry_id?, shop_id?). Shop consignment location is per (shop, factory) so factory attribution is preserved.

**Inventory core** (append-only + projections):
- `lot` (product, code, manufactured_on, expires_on, source_type/source_id)
- `cost_layer` (product, lot, source doc, original_qty, original_value, unit_cost NUMERIC(20,8))
- `inventory_event` (type, source doc, idempotency, business_date, posted_at, reversal_of)
- `stock_movement` (event, product, lot, layer, from_location, to_location, qty_base, value, entered_qty, entered_unit)
- `stock_balance` projection keyed (location, product, lot, layer): qty, value — **CHECK qty >= 0**
- stock_count / stock_count_line, transfer (dispatch/receipt for TRANSIT)

**Purchasing**: purchase (header, supplier?, currency, fx_rate, status), purchase_line, receipt, receipt_line, landed_cost (type, amount, basis VALUE/QTY/MANUAL), landed_cost_allocation, supplier_invoice, supplier_return.

**Manufacturing**: production_batch (recipe_version?, planned_qty, good_qty, rejected_qty, abnormal_loss flag/value), batch_input (lot/layer, expected, actual, value), batch_output (lot, layer), batch_waste (material, qty, reason).

**Fleet & sales**: lorry, driver_assignment (valid_from/to, one active per lorry — exclusion constraint), distribution_session (lorry, driver, business_date, status OPEN/CLOSING/CLOSED), session_count_line, discrepancy (type STOCK/CASH, amount/qty, reason, status, approved_by), delivery (type CONSIGNMENT/CREDIT/DIRECT, next_visit_on), delivery_line (captured unit_price), consignment_position (delivery_line, lot, layer, delivered, sold, returned, damaged → remaining derived), consignment_event, visit, visit_line, sales_invoice, invoice_line (COGS value + layer refs captured), credit_note, credit_note_line.

**Finance**: account (GL chart, class, is_money_account, kind CASHBOX/DRIVER_CUSTODY/WALLET/BANK/CLEARING, factory_id?, driver_id?), journal_entry (source doc, business_date, posted_at, reversal_of), journal_line (account, debit, credit, factory_id, party_type/party_id for AR/AP subledger) — **trigger asserts Σdebit = Σcredit per entry**, payment (direction, method, account, verification PENDING/VERIFIED/REJECTED, reference, session/driver), payment_allocation, supplier_payment_allocation, expense, expense_category, asset, cash_handover, account_transfer.

**Cross-cutting**: idempotency_key (company, key, request_hash, response), audit_event, attachment, sync_operation.

Chart of accounts seeded per company (factory as a dimension on lines, not separate accounts):
`Raw materials inventory`, `Finished goods inventory`, `Customer receivables (AR)`, `Driver shortage receivable`, `Unapplied customer credits`, `Supplier payables (AP)`, `Supplier advances`, `Wallet pending verification`, money accounts (Cash A, Cash B, Bankily, Masrivi, Sedad, Bank, one custody account per driver), `Fixed assets`, `Accumulated depreciation`, `Opening equity`, `Owner capital`, `Owner withdrawals`, `Sales revenue`, `Sales returns`, `COGS`, `Inventory loss`, `Abnormal production loss`, `Stock count variance`, `Cash over/short`, expense accounts per category, `FX difference`.

---

## 4. Posting engine (the core)

One function per business operation (`postPurchaseReceipt`, `postProductionBatch`, `postTransfer`, `postDelivery`, `postVisit`, `postPayment`, `postHandover`, `postExpense`, `postAsset`, `postAdjustment`, `postReversal`, …). Each runs in **one** Postgres transaction:

1. Check idempotency key: same hash → return stored result; different hash → 409.
2. Authorize: permission + factory scope + (driver) session/lorry ownership.
3. Lock rows in deterministic order (stock_balance by location→product→lot→layer, then consignment_position, then invoices, then accounts).
4. Validate: quantities > 0, availability (no negative stock), session status, version, business date / closed period.
5. Allocate layers FEFO (earliest expiry, then oldest layer), or explicit lot with exception reason.
6. Insert source document, inventory_event + stock_movements, journal_entry + lines, payment/allocations, audit_event.
7. Update projections (`stock_balance`, `consignment_position`, invoice open amount, account balance cache).
8. Store idempotency response; commit. Any error → full rollback, 409/422 with field errors.

**Rounding rule**: a layer stores `remaining_qty` and `remaining_value`. Consuming `q` takes `round2(q × unit_cost)`, except when `q = remaining_qty`, which takes exactly `remaining_value`. Σ remaining values always equals stock valuation; residuals land on the last unit. Golden check: 980 units / 28,000 → 80 sold = 2,285.71, 900 remaining = 25,714.29.

**Postings**

| Operation | Stock | Journal |
|---|---|---|
| Receipt (paid / unpaid / partial) | +RAW/PACKAGING, new layer at landed cost | Dr Inventory / Cr AP; payment: Dr AP / Cr money account |
| Landed cost | added to layers before posting, allocated once (basis stored) | included in inventory Dr |
| Production | −inputs (actual), +finished lot/layer | Dr Finished inv (+ Dr Abnormal loss if flagged) / Cr Raw inv |
| Load / unload / quarantine release / factory transfer | transfer, cost and lot preserved | none |
| Consignment delivery | LORRY → SHOP_CONSIGNMENT | none |
| Visit: sold qty | SHOP_CONSIGNMENT → sold (out) | Dr AR / Cr Revenue; Dr COGS / Cr Finished inv |
| Visit: returned | SHOP_CONSIGNMENT → LORRY (then QUARANTINE on unload) | none |
| Visit: damaged/expired | SHOP_CONSIGNMENT → QUARANTINE | none (loss only on disposal) |
| Credit sale | LORRY → sold | Dr AR / Cr Revenue; Dr COGS / Cr Inv |
| Direct sale | LORRY → sold | same + payment |
| Payment cash by driver | — | Dr Driver custody / Cr AR (excess → Cr Unapplied credits) |
| Payment wallet (unverified) | — | Dr Wallet pending / Cr AR; on verify: Dr Wallet / Cr Wallet pending |
| Handover | — | Dr Factory cash / Cr Driver custody (shortage → §9 decision) |
| Disposal / damage on lorry | → out | Dr Inventory loss / Cr Inv |
| Sold-goods return | credit note; goods → QUARANTINE at **original** layer cost | Dr Sales returns / Cr AR; Dr Inv / Cr COGS; refund is a separate payment |
| Expense | — | Dr Expense / Cr money account or AP |
| Machine | — | Dr Fixed assets / Cr money account or AP |
| Reversal | linked opposite movements; blocked if downstream stock would go negative | linked opposite entry |

Consignment allocation on a visit: the driver enters per SKU (sold, returned, damaged, remaining) where `previously held = sold + returned + damaged + remaining`; the engine applies sold/returned/damaged to open positions oldest-first (or lines the user picks) and shows the allocation on the review screen. The driver cannot enter more than the shop holds.

**Database guards** (defence in depth, tested): `stock_balance.qty >= 0` check, balanced-journal deferred constraint trigger, unique `(source_type, source_id, event_type)` on events, unique idempotency key, exclusion constraint for overlapping active driver assignments, `posted` rows protected from UPDATE/DELETE by trigger.

---

## 5. Roles and scope

Changed 2026-12-12 at the client's request: **no Owner role**. Three built-in roles plus configurable **custom roles**.

| Built-in role | Scope | Permissions |
|---|---|---|
| Super admin | every factory | all, always |
| Admin | assigned factories | union of its custom roles |
| Driver | own assignment/session | union of its custom roles (driver permissions only) |

- A custom role is a named set of permissions, for Admin accounts or for Driver accounts, never both. Back-office modules have `view` and `manage` (manage implies view); extras: `cost.view`, `approvals`, `price_override`, `settings.manage`, `roles.manage`. Driver roles can only hold `credit_sale`, `price_override`, `expense_submit`, so drivers can never receive cost or company-wide data.
- A user can hold several roles; roles are added/removed per user (user form or the role's member list). Permissions are read on every request, so changes apply immediately.
- The spec's read-only owner is now the **Lecture seule** custom role (view on every module), assigned to an admin with all factories.
- No escalation: anyone but the super admin can only create/edit roles, assign roles, or manage users whose permissions are within their own. Enforced in the API and a DB trigger stops a role reaching the wrong account type.
- Every query goes through the scope helper (company + allowed factories; drivers filtered by driver). Driver DTOs carry no cost fields.

## 6. Frontend

### 6.1 Project UI rules (from the client brief — these override the spec where they differ)

1. **Mobile-first.** Primary usage is phones; desktop is the enhancement.
2. **Navigation**: desktop = sidebar (start side: left in LTR, right in RTL). Mobile = **bottom bar for every role** with 4 main items + a "More" button that opens a **bottom sheet** listing all items. *(Overrides the spec's "admin drawer" on mobile.)*
   - Driver: Home · Shops · Visits · Stock · More
   - Admin: Home + the first modules its roles allow · More
3. **Every list**: a collapsible **search card** on top (text search + date from/to + context filters). Search runs **server-side** (debounced, `pg_trgm`, Arabic-normalised: أ/إ/آ→ا, ة→ه, ى→ي, diacritics stripped). On mobile, rows render as **expandable record cards** (summary line collapsed, details on tap); desktop uses a table in its own scroll container.
4. **Date filter** `dateFrom`–`dateTo` **defaults to the last 24 hours** on every transactional list and on dashboards. Loading everything requires an explicit "All dates" choice. The API applies the same default when the params are missing, so the default cannot be bypassed by a client bug. Lists that are balances or master data (stock on hand, shops, products, accounts, open receivables, visits due) are "as of now" and have no date filter — see decision D9.
5. **Density scales with the screen**: root font-size `clamp(13px, 0.6vw + 11px, 16px)`; spacing/radius tokens in `rem` so they shrink with it; touch targets stay ≥ 44px regardless.
6. **RTL/LTR**: only logical CSS (`ms-/me-/ps-/pe-/start/end`), `dir` on `<html>`, direction-aware icons (chevrons, back arrows) flipped, numbers always Western digits with `tabular-nums`, `dir="ltr"` isolation for phone numbers and document codes inside Arabic text.
7. **Plain copy**: short labels, no explanatory hints, no chatty placeholders, no emoji, no marketing tone. Placeholders only where they carry a format (e.g. `22 00 00 00`). Empty states are one short line plus the relevant action.

### 6.2 Design system
Spec tokens are used as-is (`#12665E` primary, `#F5F7F8` background, etc.). The ui-ux-pro-max skill (installed at `.claude/skills/ui-ux-pro-max`) confirms a flat, shadow-free, restrained style; its suggested slate palette and Calistoga/Inter fonts are **not** used because the spec defines the palette and Calistoga has no Arabic. Font: **Noto Sans Arabic** for Arabic, **Noto Sans** for French (self-hosted, subset). The skill's pre-delivery checklist runs before each milestone sign-off.

### 6.3 Components (built before pages)
AppShell (sidebar / BottomBar / MoreSheet), FactorySelector, ListSearchCard, DateRangeFilter, FilterBar, DataTable + MobileRecordCard (expandable), MetricCard, StatusLabel (icon + text, never color alone), MoneyInput, QuantityUnitInput, ProductLotPicker (FEFO-sorted, shows available), MultiRowEditor, PaymentSplit, ReviewSheet (full-screen on mobile, sticky submit above safe area), SyncIndicator, EmptyState, ErrorState (inline retry), AuditTimeline, Skeletons.

### 6.4 Driver flows (priority surface)
Home (lorry, units on lorry, cash held, visits due/overdue, 6 action tiles) → Delivery, Visit/settlement, Collect only, Returns, My stock, Today's visits (overdue → due → upcoming, tap-to-call), More (close request, expense, history, language, install help, logout). Full-screen forms, draft preserved on back, review → confirm → receipt summary with "next" action.

---

## 7. Milestones

Each milestone ends with: tests green, both directions checked at 360/390/768/1440, files changed + known gaps reported.

| # | Milestone | Content | Acceptance tests |
|---|---|---|---|
| M0 | Foundation | Monorepo, compose (pg17), migrations, seed, auth (phone+PIN / password), roles & scope middleware, audit, idempotency, i18n ar/fr, tokens, AppShell + BottomBar/MoreSheet, ListSearchCard, design-system page | A20, A35, A36, A29 (shell) |
| M1 | **Vertical slice** | Catalog/units, accounts + opening balances, purchase+receipt+payment, production (manual inputs), lorry + session + load, shop quick-create, consignment delivery, visit/settlement + split collection + wallet verify, handover, expense, machine, owner dashboard from real projections | Golden fixture both branches, A01, A04, A05, A07, A08, A10, A12, A17, A18, A34 |
| M2 | Purchasing + inventory depth | Partial receipts, supplier invoices/payments, landed cost + FX, supplier return, transfers via TRANSIT, counts, adjustments, quarantine inspection, low-stock/expiry views, CSV import with preview | A02, A03, A19, A22, A33 |
| M3 | Manufacturing depth | Recipe versions, shortage preview, waste detail, abnormal loss, batch reversal, lot lineage | A06, A26, A28 |
| M4 | Distribution depth | Credit & direct sales, price override permission, collect-only + allocation, sold-goods return/credit note/refund, session close with counts + discrepancy approval, reassignment handover, visit scheduling lists | A09, A11, A13, A14, A15, A16, A21 |
| M5 | Finance & reports | Account statements, transfers, expense categories, assets, AR/AP aging, P&L (labelled "before depreciation"), cash flow, admin dashboard, report drilldown, CSV/print | A27, A32 |
| M6 | PWA + offline (driver) | Manifest/icons, SW versioning, iOS install help, IndexedDB queue, dependency-ordered sync, conflict screen | A23, A24, A25, A30 |
| M7 | Hardening & ops | Full acceptance matrix, Playwright visual + a11y (axe) in both directions, load test (20 drivers / 10 admins), backup/restore drill, runbook, role training notes | A31 + regression |

---

## 8. Risks

| Risk | Mitigation |
|---|---|
| Settlement model wrong (consignment vs credit) | D1 confirmed: consignment primary, credit by permission |
| Float drift in money | decimal.js only; NUMERIC in DB; property tests on rounding/allocation |
| Concurrent drivers/admins double-consume stock | Row locks + CHECK constraint + concurrency integration test (A22) |
| Duplicate postings from retries | Idempotency keys generated client-side per action, stored server-side (A23) |
| Cost leaking to drivers | Separate driver DTOs; test asserts no cost keys in driver payloads |
| "Last 24h" default hides data users expect (e.g. dashboard month view) | Presets (24h / today / 7d / month / all) one tap away; D9 |
| Offline scope creep | Online-first through M5; offline only for driver flows in M6 |
| Arabic text clipping at 360px | Playwright screenshots at 360px RTL every milestone |
| No real client data yet | Deterministic fictional seed only; import tooling in M2 |

---

## 9. Decisions needed before coding

Blocking (affect accounting or inventory integrity). ✅ = confirmed by client; others are proposed defaults:

| ID | Question | Proposed default |
|---|---|---|
| D1 | Settlement model: is consignment the main flow, and is credit sale (ownership passes at delivery) also used? | **Both; consignment primary; credit sale only for drivers with permission** — ✅ confirmed |
| D2 | Inventory valuation | **Actual cost layers (FIFO by layer, FEFO physical pick)** |
| D3 | Production loss | **Absorbed into good units (normal) by default; admin can flag a batch's loss as abnormal → expensed** — ✅ confirmed |
| D4 | Cash handover shortage/excess | **Recorded as a discrepancy; on manager approval, shortage goes to a "Driver shortage" receivable (owed by driver), excess to "Cash over/short" income. No silent write-off** — ✅ confirmed |
| D5 | Damaged/expired goods found at a shop | **Company bears it: quarantine, then loss on disposal. Charging the shop is done as a separate credit sale** — ✅ confirmed |
| D6 | Who verifies wallet payments (Bankily/Masrivi/Sedad)? | **Admins with `finance` permission; pending amounts never count as company funds** |
| D7 | Landed cost basis | **By value; per-purchase override to quantity or manual** |
| D8 | Price list | **Product default price + per-user override permission; shop-specific price lists deferred to M4** |

Non-blocking (UI / scope):

| ID | Question | Proposed default |
|---|---|---|
| D9 | "Last 24h" default on dashboards too (spec wireframe shows "This month")? | **24h default everywhere with one-tap presets**; balance tiles are as-of the end date |
| D10 | Admin login | **Phone + password**, drivers phone + numeric PIN. Production minimums 10 chars / 6 digits; development and test 4 (all seed accounts use `1234`, client request). MFA later |
| D11 | Multi-day production / WIP, co-products | **Not in MVP**: one output per batch, same-day posting |
| D12 | Depreciation | **Not in MVP**; profit labelled "before depreciation" |
| D13 | Languages | **Arabic (default) + French** |
| D14 | Driver handover frequency | **Daily expected; open custody across days allowed but flagged on dashboard** |

---

## 10. M1 implementation notes (2026-12-16)

Verified by `apps/api/test/golden.test.ts` (spec golden fixture, both branches, through the HTTP API on PostgreSQL) and `e2e/m1-driver.spec.ts` (driver consignment + visit on a 360px phone, dashboard).

Modelling decisions taken while building (no accounting rule changed):

| Topic | Decision |
|---|---|
| Cost tracking | Balance rows per **location × cost layer**. Moving goods carries their exact layer cost; taking a whole row takes its exact remaining value, so rounding never strands cents. Reproduces 2,285.71 / 25,714.29 / 142.86 exactly. |
| Returns at a shop | Unsold returns and damaged goods move to the **lorry's quarantine location** (physically aboard, not sellable). Unloading moves them to the factory quarantine; inspection then releases (lot and expiry kept) or disposes (inventory loss). |
| Visit allocation | Sold, then returned, then damaged quantities are applied to the shop's open consignment lines **oldest first**; the response returns the allocation. |
| Collections | Cash → the driver's custody account (verified). Wallet/bank → **pending verification** clearing account until a finance user confirms; the receivable is reduced at collection, company funds only at verification. Excess payment → shop credit (liability). |
| Spending | Purchases, expenses, machines and handovers cannot take a money account below zero. |
| Dashboard dates | Period figures use business dates in the window; balances are as of its end date. Default window last 24 h (UI rule) → yesterday..today in business dates. |
| Trend | Revenue vs confirmed collections; one MRU axis; table view. Colours validated with the dataviz validator (brand teal is too grey for a data series). |

Not in M1 yet (planned milestone):

- Session close with physical count, discrepancy and approval; cash-handover shortage/excess rule D4 (M4). Handover currently moves an amount up to the custody balance.
- Sold-goods return with credit note and refund; wallet payment rejection/reversal; applying an existing shop credit to a new invoice (M4).
- Separate receipt/invoice, partial receipts, supplier payments for open payables, supplier returns, FX purchases, CSV import (M2). A payable is created but cannot yet be paid from the UI.
- Recipes/BOM, batch reversal, lot recall view (M3). Inter-factory transfers, stock counts and adjustments (M2).
- Opening balances UI, account transfers, owner capital/withdrawals, account statements beyond money accounts, exports (M5).
- Offline queue and PWA install (M6).
