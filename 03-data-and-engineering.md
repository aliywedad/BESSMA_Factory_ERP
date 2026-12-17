# 03 — Data model, architecture and engineering rules

## Architecture
Proposed greenfield stack: React/TypeScript/Vite PWA, typed REST API (Node.js with Fastify or NestJS), PostgreSQL 17, Docker Compose, Traefik reverse proxy/TLS, Ubuntu 24.04 VPS, S3-compatible object storage for attachments/backups. Use a modular monolith initially, not microservices. Existing repository conventions take priority where applicable. Separate modules: identity, catalog, purchasing, inventory, manufacturing, fleet, sales/consignment, finance, reporting, audit and sync. Server is authoritative. Do not use browser local storage as primary database. Provide migrations, deterministic development seeds, test fixtures, environment template, health endpoints and deployment/restore runbook. No secrets in git or client bundle.

```mermaid
erDiagram
 COMPANY ||--o{ FACTORY : owns
 FACTORY ||--o{ STOCK_LOCATION : contains
 FACTORY ||--o{ LORRY : operates
 USER ||--o{ DRIVER_ASSIGNMENT : serves
 LORRY ||--o{ DRIVER_ASSIGNMENT : assigned
 LORRY ||--o{ DISTRIBUTION_SESSION : runs
 PRODUCT ||--o{ PRODUCT_UNIT : supports
 PRODUCT ||--o{ LOT : identifies
 PRODUCT ||--o{ RECIPE : outputs
 RECIPE ||--o{ RECIPE_LINE : requires
 PRODUCTION_BATCH ||--o{ BATCH_INPUT : consumes
 PRODUCTION_BATCH ||--o{ BATCH_OUTPUT : creates
 LOT ||--o{ STOCK_MOVEMENT : traces
 STOCK_LOCATION ||--o{ STOCK_MOVEMENT : source_or_destination
 SHOP ||--o{ DELIVERY : receives
 DELIVERY ||--o{ DELIVERY_LINE : contains
 SHOP ||--o{ VISIT : receives
 SHOP ||--o{ SALES_INVOICE : owes
 SALES_INVOICE ||--o{ PAYMENT_ALLOCATION : settles
 PAYMENT ||--o{ PAYMENT_ALLOCATION : applies
 JOURNAL_ENTRY ||--o{ JOURNAL_LINE : contains
 ACCOUNT ||--o{ JOURNAL_LINE : records
```
Diagram is conceptual; source and destination use separate foreign keys, and lots/stock movements link to original documents. Include company_id on tenant-scoped tables, enforce composite foreign keys or equivalent verified tenant restrictions. Every factory-bound operation has explicit factory_id, except genuinely corporate records.

## Suggested relational entities
Use UUID/ULID primary keys; human-readable document numbers unique per company/type or factory/year. UTC timestamps; business date Africa/Nouakchott, display localized. Numeric precision: quantities NUMERIC(20,6), unit cost NUMERIC(20,8), monetary totals NUMERIC(20,2) (configurable if business needs finer precision); no binary floating point for posting calculations. Deterministic rounding and residual allocation on final line. Preserve original amounts and rates. Common columns created_at, created_by, updated_at, status, version; archived_at for master data. Posted documents immutable.

| Entity | Key fields and relationships |
|---|---|
| company, factory | name, code, location text, active, default currency/timezone |
| user, role, permission, user_factory, user_role | phone unique within login domain, PIN hash, role assignments, scopes, disabled_at |
| product, unit, product_unit | type, SKU, multilingual name, base unit, conversion numerator/denominator, expiry tracking, alert threshold, active |
| supplier, shop | names/phone/location optional where permitted; customer code generated, assigned route, visit interval |
| warehouse / stock_location | factory, type RAW/PACKAGING/FINISHED/LORRY/SHOP_CONSIGNMENT/QUARANTINE/TRANSIT/WIP; related lorry/shop ID; shop location may be factory-specific |
| lot, cost_layer | product, lot code, manufacture/expiry, original receipt or batch, original quantity and cost, remaining quantity |
| purchase_order, purchase_line, receipt, receipt_line | supplier, warehouse, date, qty/unit/base qty, ordered/received, invoice, currency, rate, costs and lot |
| supplier_invoice, landed_cost_allocation | purchase/receipt references, totals, due date, allocation basis and allocated cost |
| inventory_event, stock_movement, stock_balance | event type/status/idempotency; product, lot, layer, from/to location, qty, unit cost, source document; balance projection keyed by location/product/lot/layer |
| stock_count, stock_count_line, transfer | expected/counted/variance, approver; origin, destination, dispatch/receipt status |
| recipe, recipe_line | output SKU, version, target quantity/yield, component, expected base quantity, effective date |
| production_batch, batch_input, batch_output | factory, recipe version optional, planned/actual, input lots/quantity/cost, output lots/good qty, waste and reasons |
| lorry, driver_assignment, distribution_session | plate, factory, assigned driver, valid from/to, business date, status, opening/closing counts, discrepancy approvals |
| delivery, delivery_line | shop, session, factory, type CONSIGNMENT/CREDIT/DIRECT, SKU/lot, qty, captured price, status, next visit |
| consignment_position, consignment_event | delivery line, original quantity, sold, returned, disposed, remaining, captured unit selling price and cost layer |
| visit, visit_line | shop, driver, date, next date, outcome, linked consignment line, quantities sold/returned/damaged/remaining |
| sales_invoice, invoice_line, credit_note | customer, source delivery/visit, date, recognized amount, cost, open amount projection, original invoice for credit |
| payment, payment_allocation | direction, amount, currency, account, payer/payee, factory, driver, reference, verification state, linked invoice(s), allocation amount |
| account, journal_entry, journal_line | account class, parent/control account, factory/corporate scope, posting date, document type/id, debit/credit and currency |
| expense, asset, cash_handover | category, amount, account/payable, attachment; machine cost/life/status; driver custody and recipient, counted amount and approval |
| audit_event, attachment, sync_operation | actor, action, entity, before/after (exclude secrets), time, device; object key; operation UUID, payload hash, result, conflict status |

Use projections for fast balance/report queries but retain append-only stock and journal events as source of truth. No deleting referenced records; draft deletion may be permitted and audited. Unique constraint on source event/type prevents duplicate postings. Store financial allocations separately rather than inferring from customer balance. Multiple payments per invoice, multiple invoices per payment, no over-allocation. Consignment remaining computed from events; snapshot only as derived cache. Sales invoice lines capture COGS layers so later return can reverse original cost rather than current average.

## Posting mechanics and invariants
Proposed valuation: actual receipt/batch cost layers, FEFO physical allocation and cost from selected layers. Confirm with client/accountant; if weighted average is preferred, implement a documented alternative, not mixed methods. Track cost layers even within same lot when costs differ. On each operation use a database transaction with row locks on stock/cost/consignment and account-related allocation rows in deterministic order. Validate scope, quantities, version, status, posting period and available balances; insert source document and stock/journal events, update projections, commit together. On conflict rollback entirely, return actionable error. No negative on-hand stock. No phantom balances after partial failure. Transfers preserve cost and lot. Production input and output values balance after explicit waste/overhead treatment. Sum of remaining cost layers equals stock valuation. Sum of consignment events equals original delivered quantity. Journal entry debits equal credits, even for multi-account receipts. Correction is linked reversal plus replacement, blocked if downstream stock would become negative; require authorized reconciliation. No historical cost rewrite without documented adjustment events. Lock closed periods if enabled; restrict backdating and show actual posting date vs business date.

### Example journal entries (operational double-entry, confirm accounting policy)
| Event | Debit | Credit |
|---|---|---|
| Receive purchased stock with invoice | Raw inventory | Supplier payable |
| Pay supplier | Supplier payable | Cash/wallet/bank |
| Produce finished goods | Finished inventory (and abnormal loss if applicable) | Raw inventory (and approved cost clearing) |
| Transfer to lorry/shop on consignment | No general-ledger revenue; location subledger movement | No revenue |
| Confirm shop sale | Customer receivable; COGS | Sales revenue; finished inventory |
| Collect customer payment | Driver cash custody or company account | Customer receivable (or unapplied customer credit) |
| Cash handover | Factory cash | Driver cash custody |
| Ordinary expense | Expense | Account or payable |
| Machine acquisition | Fixed asset | Account or payable |
| Dispose damaged stock | Inventory loss | Inventory |
| Depreciation, if configured | Depreciation expense | Accumulated depreciation |

Purchases received before invoice use received-not-invoiced clearing if separate receipt/invoice flow enabled. Refunds/credit notes reverse relevant sale/receivable and inventory only when actual goods returned and valued appropriately. Do not double count costs through both inventory and expenses. Opening balances require balanced opening journal and matching inventory/customer/supplier subledgers. Driver cash may remain pending across days only under approved policy. Payments pending verification must not count as confirmed company cash; use pending status or clearing account, with explicit finalization. No integration with mobile-money providers assumed.

## API contracts (illustrative REST)
Prefix `/api/v1`. Authentication returns secure session cookie or equivalent secure token strategy. All list endpoints pagination, filters and stable sorting. All writes validate schema, role, factory scope and idempotency key. Drafts may use optimistic version; posted operations never PATCH quantities or money. Examples:
```
POST /auth/login                 {phone,pin}
GET  /me                         roles, factories, current assignment
GET  /dashboard?factory=all&from=...&to=...
GET  /products?type=RAW&search=...
POST /products/bulk              {rows:[...]}
POST /purchases                  draft header/lines
POST /purchases/:id/receive      {lines:[{lineId,qty,unitId,lot,expiry}],warehouseId}
POST /supplier-payments          {accountId,amount,allocations:[...]}
GET  /stock?locationId=...&asOf=...
POST /transfers                  {from,to,lines:[{productId,lotId,qtyBase}]}
POST /stock-counts/:id/post      {version,reason}
POST /production-batches         {factoryId,recipeId?,inputs,outputs,waste, businessDate}
POST /production-batches/:id/post {version}
POST /sessions                   {lorryId,driverId,businessDate}
POST /sessions/:id/load          {warehouseId,lines:[...]}
POST /shops                      {name?,phone?,owner?,locationText?,notes?}
GET  /shops/:id/statement
GET  /visits?status=due&driver=me
POST /deliveries                 {sessionId,shopId,type,lines:[...],nextVisitDate}
POST /visits                     {shopId,sessionId,settlements:[{deliveryLineId,sold,returned,damaged}],payments:[...],nextVisitDate}
POST /payments                   {shopId,amount,accountId,allocations:[...],reference?}
POST /sessions/:id/close          {counts,cashCount,notes}
POST /cash-handovers             {sessionId,fromAccountId,toAccountId,amount}
POST /expenses                   {factoryId,categoryId,amount,accountId?,notes?}
POST /account-transfers          {fromAccountId,toAccountId,amount}
POST /assets                     {factoryId,name,cost,accountId?,purchaseDate}
POST /documents/:id/reverse      {reason}
GET  /reports/:type?from=...&to=...&factory=...
POST /sync                       {operations:[{operationId,type,payload,baseVersion}]}
```
Return IDs, status, document number, authoritative resulting balances, warnings and field validation errors. Use HTTP 409 for conflict, 422 for business validation, 403 scope/permission, 401 auth, 429 rate limit. Idempotency key unique per company/operation; replay same payload returns original result, mismatched payload returns conflict. Multi-action visit can post settlement/payment/new delivery atomically or use explicitly linked steps with resumable state; never silently leave partial unexplained results.

## PWA, offline and security
Install manifest (name, short name, icons including maskable, start_url, standalone, theme/background), HTTPS, service worker versioning, offline app shell. On iOS provide Add to Home Screen instructions; do not claim automatic install prompt. On Android use browser install where supported. Cache public assets, not unrestricted authenticated API responses. Proposed offline scope: driver only, assigned shop and inventory snapshot, drafts and pending deliveries/visits/collections queued in IndexedDB. Minimize sensitive cached data; clear on logout and account change, enforce session expiration, device revocation on next connectivity. Never promise remote wipe while device offline. Use explicit pending/synced/conflict states; server validates against authoritative quantity/assignment. Local availability subtracts queued operations; avoid concurrent offline drivers on same lorry through exclusive assignment and warn when snapshot stale. Conflicts require manager resolution, no automatic financial merge. Pending collections display separately from verified balances. Retry with same operation IDs and preserve dependency order (shop create before delivery, delivery before settlement). Foreground sync on app open/connection return and manual retry; background sync not guaranteed on iOS. Admin posting/financial reports online-first. Confirm offline scope in contract; optional staged delivery if budget limited.

Phone + numeric PIN proposed for ease; require at least six digits, salted Argon2id hash, throttling per account/device/IP, progressive lockout, secure reset by authorized admin, revoke sessions on reset. Owner/admin stronger authentication (password/passkey or MFA) proposed due to financial access. HTTPS, secure HttpOnly SameSite cookies with CSRF protection where needed, input validation, parameterized SQL, strict CORS, least privilege, no secrets in logs. Server authorization on every endpoint and export, not just hidden menus. Driver never gets unauthorized cost or other driver data in payload. Signed short-lived attachment URLs, file size/type restrictions and malware scanning where possible. Audit permission changes and financial posting; redact PINs/tokens. Document data retention and local privacy requirements before go-live.

## Deployment and operations
Docker services: proxy, frontend, API, PostgreSQL, optional worker for exports/backups. Database private network, no public database port. Separate staging and production. Migrations run with backups and reviewed rollback/forward plan. Nightly encrypted database backups to offsite S3-compatible storage (e.g. Cloudflare R2), attachment backup/retention, restore drill before launch and periodically. Proposed RPO 24h, RTO 4h pending infrastructure agreement; improve with WAL backups if required. Monitor disk, DB connections, API errors, latency, backup status, failed sync, certificate expiry. Structured logs with correlation IDs and no sensitive data; alerts to responsible support team. CI runs typecheck, lint, unit/integration/E2E, builds image. Use database migrations in version control; no production schema changes manually. Load test against agreed volume (proposed baseline 20 simultaneous drivers and 10 admins, adjust to actual fleet). Paginate large histories, index stock location/product/lot, document dates/factory, shop due dates, invoice status, movement source and journal account/date. Validate query plans. Use transactional outbox for external notifications if added, not direct side effects before commit.
