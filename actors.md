# Test actors

Development and test only. Created by the dev seed (`pnpm db:reset && pnpm db:seed`); the automated tests use the same accounts in the test database. All names and phones are fictional.

**Every account signs in with `1234`** (drivers as a PIN, everyone else as a password). The 4-character minimum applies in development and test only; production keeps the spec's minimums (6-digit PIN, 10-character password).

| # | Name | Built-in role | Custom roles | Factories | Phone | Lang | What to test with it |
|---|---|---|---|---|---|---|---|
| 1 | Sidi Mohamed | Admin | Lecture seule (read only) | A, B | 22000001 | ar | Sees everything, cannot change anything |
| 2 | Mariem Ahmed | Super admin | — (has every permission) | all | 22000002 | fr | Users, custom roles, settings |
| 3 | Mohamed Lemine | Admin | Responsable d'usine | A | 22000003 | ar | Day-to-day admin of Factory A; can manage users but not roles |
| 4 | Aicha Brahim | Admin | Caissier | A | 22000004 | fr | Finance only; no user access |
| 5 | Cheikh Ould Ali | Admin | Responsable d'usine | B | 22000005 | ar | Second factory; anything in Factory A is refused |
| 6 | Ahmed Salem | Driver | Chauffeur - vente à crédit | A | 33000001 | ar | Driver allowed to sell on credit |
| 7 | Moussa Diallo | Driver | Chauffeur | A | 33000002 | fr | Standard driver |
| 8 | Khadijetou Sy | Driver | Chauffeur | B | 33000003 | ar | Driver in the second factory |
| 9 | Yahya Ba | Driver (deactivated) | Chauffeur | A | 33000009 | ar | Sign-in must be refused |

Added by hand to the local dev database (not in the seed, so `db:reset` removes it; recreate it from Users → New user):

| Name | Built-in role | Factories | Phone | Lang |
|---|---|---|---|---|
| Admin | Super admin | all | 34135930 | ar |

## Custom roles in the seed

| Role | For | Permissions |
|---|---|---|
| Responsable d'usine / مدير مصنع | Admin | Manage every module, see costs, approvals, price override. Not roles or settings |
| Caissier / أمين الصندوق | Admin | Finance (manage), sales (view), reports (view) |
| Lecture seule / اطلاع فقط | Admin | View every module, audit and costs; no writes |
| Chauffeur / سائق | Driver | Submit expenses |
| Chauffeur - vente à crédit / سائق - بيع بالآجل | Driver | Credit sales, submit expenses |

Roles are edited under **Rôles / الأدوار**. Changes apply immediately to everyone holding the role; no re-login needed.

## Seed data these actors work against

Everything starts from the golden-fixture state: no stock, no receivables or payables, **Cash A 100,000 MRU** against opening equity.

- Factory A (Nouakchott) and Factory B (Nouadhibou), each with Raw, Packaging, Finished and Quarantine warehouses.
- Lorries A1 (Ahmed Salem), A2 (Moussa Diallo) in Factory A and B1 (Khadijetou Sy) in Factory B. Each lorry also has a returns area. **Sessions are not open**: an admin opens one under Flotte / الأسطول before the driver can deliver.
- Money accounts: Cash A, Cash B, Bankily, Masrivi, Sedad, Bank, and one custody account per driver.
- Catalog: Milk (L), Sugar (kg), Milk powder (kg, bag = 25 kg), 1L carton (pcs, case = 24), 500ml carton (pcs, case = 24), Cap (pcs), Milk 1L (pcs, 50 MRU, 10-day shelf life), Water 500ml (pcs, 15 MRU).
- Suppliers: Laiterie du Fleuve, Emballages Atlantique.
- Shops: Boutique Nour, محل الأمل and one unnamed shop (`#0003`) for Ahmed Salem; Épicerie du Port for Moussa Diallo; دكان البركة for Khadijetou Sy.
- Expense categories: wages, fuel, electricity, rent, repairs, transport, other.

### Walk through the golden flow by hand

1. **Mohamed Lemine** (22000003): Achats/المشتريات → buy 1,000 L milk @25 and 1,000 1L cartons @3, paid from Cash A.
2. Same user: الإنتاج → output Milk 1L, planned 1,000, good 980, rejected 20, inputs milk 1,000 + carton 1,000.
3. Same user: الأسطول → A1 → open session → load 100 Milk 1L.
4. **Ahmed Salem** (33000001, on the phone): تسليم المنتجات → Boutique Nour → 100 on consignment.
5. Ahmed: Boutique Nour → بدء الزيارة → sold 80, returned 15, cash 3,000 + Bankily 1,000.
6. Mohamed: Finance → pending → confirm the Bankily payment; remise de caisse 3,000 from Ahmed to Cash A.
7. Dashboard: revenue 4,000, COGS 2,285.71, inventory 25,714.29, cash 75,000, Bankily 1,000.

`pnpm db:reset && pnpm db:seed` returns to the start state.

## Lockout behaviour to expect

Five wrong codes in a row lock the account for 15 minutes, doubling after each repeat lockout. More than 20 sign-in attempts a minute from one address are throttled. Resetting someone's code signs them out on every device.
