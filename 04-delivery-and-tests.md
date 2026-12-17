# 04 — Implementation plan, acceptance tests and decisions

## Build order
1. Discovery: confirm settlement ownership model, sample purchase/production/driver sheets, shop statement, chart of accounts, actual units and factory roles. Walk through one real day with client. Agree scope and definition of done.
2. Foundation: repo, migrations, tenant/factory scopes, login/roles, app shell RTL/LTR, design tokens and reusable inputs, catalog/units, suppliers/shops, opening balances, accounts. Design review using owner and driver wireframes before expanding UI.
3. Purchasing + inventory: receipt, landed cost, supplier payment, stock transfers, lots/expiry, adjustments/counts. Complete tests for quantity and money.
4. Manufacturing: recipe versions/manual inputs, production posting, cost/yield/waste, traceability. Validate against actual factory batch.
5. Distribution: fleet and assignments, sessions/loading, driver mobile flow, direct/credit/consignment delivery, shop/visit schedule, returns and settlement, handover. Test complete lifecycle on real phones.
6. Finance and reports: journal-backed accounts, expenses/assets, receivables/payables, dashboards and exports, reconciliation. Finance engine is developed alongside posting in earlier phases, not bolted on at end.
7. PWA/offline resilience: installability, pending queue, idempotency/conflicts, device and permission tests. Offline capability gated by approved scope; online-first works first.
8. Pilot: import opening data with preview, one factory and small driver group, parallel reconcile against existing records, train role-specific users, fix blockers, then roll out. Add second factory in test before release. Hand over source, deployment and operational documentation according to contract.

No fixed time/cost estimate implied. Each phase requires working tested flows, not screenshots alone. Use seeded demo data separated from production. No fake payment integrations or dummy buttons. Do not expand into payroll, GPS tracking, statutory tax filings, automated wallet integrations, e-commerce or full maintenance management without separate agreement.

## Golden end-to-end fixture (fictional MRU)
Start with zero stock and customer/supplier balances, company cash 100,000 MRU opening equity. Buy and immediately pay for 1,000 L milk at 25 and 1,000 cartons at 3; cash becomes 72,000, raw stock cost 28,000. Manufacture 980 finished 1L cartons with normal loss of 20 equivalent units, cost total 28,000, per good unit 28.57142857 (round at posting, preserve residual). Load 100 cartons on lorry. Consign all 100 to Shop A at 50 MRU each: shop holds 100, lorry 0, warehouse 880; no revenue or receivable. Visit: confirm 80 sold, return 15 to quarantine, leave 5 at shop; collect 3,000 cash into driver custody and 1,000 into company Bankily verified. Revenue 4,000, COGS approximately 2,285.71, gross profit approximately 1,714.29, receivable zero; remaining company inventory 900 units worth approximately 25,714.29. Warehouse 880, quarantine 15, shop 5. Company cash 72,000, Bankily 1,000, driver custody 3,000. Hand over 3,000 to factory cashier: cash 75,000, driver custody zero; total financial account balances remain 76,000. Record fuel expense 200 from cash: cash 74,800, operating profit before depreciation/tax approximately 1,514.29. Buy machine for 10,000 from cash: cash 64,800, asset cost 10,000, operating profit unchanged until configured depreciation. Verify total cash/wallet balance 65,800; inventory + assets + financial balances approximately 101,514.29 equals opening equity plus profit. All rounding residuals reconcile exactly at posting precision. Inspect returned goods, approve 10 for resale and dispose 5; stock reduces to 895, loss approximately 142.86, profit reduced by that amount. No new revenue from return or handover. If shop instead confirms 85 sold and returns 15, no remaining consignment and 250 receivable after 4,000 collected. Test both branches separately.

## Acceptance matrix
| ID | Scenario | Required result |
|---|---|---|
| A01 | Purchase 100 cases x 24 pieces | Stock +2,400 pieces; original units retained |
| A02 | Partial receipt, unpaid then partial payment | Only received stock counted; payable and money reconcile |
| A03 | Freight allocation, foreign currency | Landed costs allocated once; MRU and original currency traceable |
| A04 | Production 1,000 expected, 980 actual | Inputs deducted, output added, 98% yield, cost and loss correct |
| A05 | Attempt production with unavailable input | Whole transaction rejected, no partial movement |
| A06 | Recipe revision | Existing batch unaffected; new version used only when chosen |
| A07 | Load lorry and distribute 150/650/20 of 1,000 | 180 remains; no revenue for consigned 650; damaged goods explicit |
| A08 | Quick shop registration without details | Generated unique internal label; no mandatory GPS or phone |
| A09 | Default visit date plus custom date | Seven calendar days default; override persists and due list accurate |
| A10 | Consignment golden fixture | Stock, revenue, debt, collection and custody match expected values |
| A11 | Credit sale 100 units at 50 | 5,000 revenue/receivable, no company-owned stock at shop |
| A12 | Split collection 3,000 cash +1,000 wallet | Correct destination accounts, allocation, no duplicate revenue |
| A13 | Partial payment and later collection | Outstanding debt correct, oldest/selected allocation visible |
| A14 | Return unsold/expired goods | Quarantine movement, no fake refund, no expiry reset |
| A15 | Sold goods return with refund | Credit note and original cost treatment; separate refund |
| A16 | Lorry close with mismatch | Reason/approval required, no silent adjustment |
| A17 | Driver handover | Cash moves between accounts; no income/expense |
| A18 | Machine acquisition | Asset and cash/payable correct; excluded from ordinary expenses |
| A19 | Factory transfer | Stock preserved in transit, consolidated totals unchanged |
| A20 | Owner read-only | All write endpoints denied, scoped read/report available |
| A21 | Driver attempts another lorry or cost report | API denies; sensitive data absent from payload |
| A22 | Two simultaneous stock deductions | One fails if insufficient; no negative stock |
| A23 | Network drops after commit and retry | Same operation returns original result; no duplicate stock/payment |
| A24 | Offline shop creation then delivery | Dependency order respected, pending visible, correct sync |
| A25 | Offline conflicting stock/assignment | Explicit conflict, authorized resolution, no silent overwrite |
| A26 | Backdated reversal with downstream consumption | Block unsafe reversal, require valid corrective workflow |
| A27 | Dashboard date/factory filter | Source drilldown matches totals; internal transfers excluded |
| A28 | Lot recall | Trace ingredient lots to batches and delivered shops/lorries |
| A29 | Arabic RTL / French LTR, 360px phone | No overflow/clipped inputs, correct numbers, touch/keyboard access |
| A30 | Install PWA on iOS/Android | Standalone launch, update handling, offline shell; no false claims |
| A31 | Backup restore to staging | Recovered inventory/journal/attachments reconcile |
| A32 | Export restricted report | Correct scope, dates, totals, currency and no unauthorized costs |
| A33 | Stock count and waste | Variance approved, movement journal traceable, valuations reconcile |
| A34 | Unverified wallet payment | Pending distinguished from confirmed funds; verification posts once |
| A35 | Factory-specific admin tries cross-factory write | Denied server-side, audited where appropriate |
| A36 | PIN brute-force and deactivated user | Rate limits and session revocation effective |

Unit tests cover conversions, cost allocation/rounding, settlement quantities, journal balancing, dates and permissions. Integration tests use real PostgreSQL transactions and concurrency. E2E tests cover golden flow and core mobile interactions, preferably Playwright. Test zero/negative inputs, decimal quantities, large numbers, duplicate references, empty optional fields, lot expiry, multiple factories and session reassignment. Verify actual dashboards against independently calculated fixture totals. Run accessibility and visual regression checks on both directions. Require no open critical data-loss/security/accounting defects before pilot.

## Open decisions — confirm with client before architecture freeze
| Decision | Proposed default / reason |
|---|---|
| Consignment vs credit sale | Both workflows documented; consignment primary. Confirm ownership, point of sale recognition and how sold quantities are known. This is highest priority. |
| Shop payment vs returned product | Distinguish unsold returns from repayment using already-owned goods; confirm if latter happens and agree valuation/credit note policy. |
| Production recipe | Optional recipe templates, actual inputs manually confirmed. Confirm multi-output/WIP need. |
| Driver cash custody | Record separate custody until cashier handover. Confirm daily vs multi-day handover and who approves. |
| Wallet accounts | Manual reference/verification initially; confirm company vs driver wallets and who verifies. No provider integration assumed. |
| Inventory valuation | Cost-layer method proposed; accountant confirms normal/abnormal loss and overhead treatment. |
| Food traceability | Lot/expiry and quarantine recommended; confirm batch labeling and shelf-life/recall obligations. |
| Factory ownership of stock at shops | Keep factory attribution per delivery; confirm shared shops and inter-factory settlement. |
| Tax, statutory accounting, depreciation | Operational financial reporting first; confirm legal/accounting requirements and accountant-approved rules before claiming compliance. |
| Roles | Owner viewer, local admin configurable, drivers; confirm who can approve discrepancies, change prices or manage accounts. |
| Languages and currency | Arabic/French and MRU proposed; confirm old ouguiya display, tax/currency precision and import currencies. |
| Offline | Driver queue proposed; confirm connectivity, device ownership, simultaneous drivers and budget. |
| Returns and cold chain | Quarantine by default; agree who can approve resale, responsibility for expiry/damage. |
| Pricing | Default product price with authorized override; confirm shop-specific pricing, discounts, commissions, taxes. |
| Existing data | Request actual product list, stock counts, supplier debts, shop consignment balances, receivables and financial balances. |
| Deployment and support | Confirm hosting, backups, recovery targets, maintenance and training scope. |

## Developer handover checklist
- Working staging and production deployment instructions, environment variables, migrations, backup/restore documentation.
- ERD and API contract maintained against actual implementation; role matrix and accounting posting rules documented.
- Test suite and results, example fixture, screenshots of core flows, unresolved items with owner and status.
- Role-specific short training instructions (administrator, driver, remote owner), how to correct mistakes, print/export and reconcile.
- Import templates with example rows; validate duplicates, balances and units before posting; opening date and audit trail.
- No production secrets, customer data or copied demo figures in source. Confirm source code and infrastructure handover terms separately.

## Prompt to start work in Claude Code / Codex
Read README and all numbered Markdown files in this folder. Treat business invariants and acceptance fixtures as requirements; treat PROPOSED decisions as assumptions to confirm. Inspect repository first. Output a concise implementation plan, data model and risk list; identify decisions that block correct accounting. Do not change code until plan is reviewed if working in an existing repository. For greenfield, scaffold the agreed stack and implement a tested vertical slice first: purchase -> production -> lorry load -> consignment -> visit/collection -> owner dashboard. Use the design tokens and wireframes; show realistic responsive screens, Arabic RTL and French LTR. Do not hardcode financial figures. Add automated tests for each posting and reconciliation. At each milestone report files changed, tests run, known gaps and next steps. Never claim a feature is complete until the actual workflow and data integrity have been verified.
