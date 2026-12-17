# Manufacturing, Packaging & Distribution ERP
## BESSMA AI — Developer handoff

Build a mobile-first, installable PWA for a Mauritanian food/beverage manufacturer that imports packaging, purchases ingredients, manufactures finished goods, distributes through lorries, places goods with shops, collects payments and receives unsold goods. The owner abroad has read-only consolidated visibility. Local administrators operate factories; drivers operate their assigned routes and stock. Support additional factories without a redesign.

> **Using the app:** see [TUTORIAL.md](TUTORIAL.md) (every screen and button, plus a demo script) and [actors.md](actors.md) (test accounts). Developers: [DEVELOPMENT.md](DEVELOPMENT.md).

### Read in this order
1. `01-business-and-workflows.md` — complete scope and operational rules.
2. `02-interface-and-design.md` — navigation, screen wireframes, design system and Claude implementation brief.
3. `03-data-and-engineering.md` — database, transaction invariants, API, security, offline and deployment.
4. `04-delivery-and-tests.md` — implementation sequence, acceptance scenarios and unresolved decisions.

### Business map
```mermaid
flowchart TD
 P[Suppliers / Imports] --> R[Raw materials and packaging stock]
 R --> M[Production batches]
 M --> F[Finished goods warehouse]
 F --> L[Lorry inventory]
 L --> S[Shop consignment inventory]
 L --> D[Direct sales]
 S --> V[Visit: sale confirmation / collection / return]
 V --> A[Financial accounts]
 D --> A
 V --> L
 L --> F
 V --> Q[Quarantine / wastage]
 A --> O[Owner consolidated dashboard]
```

### Non-negotiable principles
- Every stock movement and financial movement is traceable; never edit a posted balance directly.
- Delivery on consignment is not revenue. Cash received is not necessarily revenue either.
- Track inventory at cost, potential sales at selling price, receivables and cash separately.
- Driver and lorry are separate entities; reassignment does not rewrite history.
- UI simplicity is mandatory; accounting complexity stays behind guided actions.
- All example figures are fictional and currency defaults to MRU (new ouguiya). Do not silently convert MRO to MRU.
- Decisions marked PROPOSED are implementation defaults, not confirmed client requirements. Confirm the open items before committing scope, especially settlement model, recipe method, cash custody and offline behavior.

### Definition of done
A complete vertical flow from purchase to production to loading to shop delivery to settlement to driver close to owner dashboard is demonstrated with reconciled quantities and money, including partial payments, returns, damaged stock, permissions and a second factory. No placeholder dashboard metrics or fabricated financial reports in production.
