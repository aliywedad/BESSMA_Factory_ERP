-- 0003 operations: catalog, locations, cost layers, stock movements, ledger, purchasing,
-- production, fleet, shops, consignment, sales, payments, expenses, assets.
-- Posted rows are append-only; projections (stock_balance, consignment_position) change only inside posting transactions.

-- ---------- numbering ----------------------------------------------------------
CREATE TABLE doc_counter (
  company_id uuid NOT NULL REFERENCES company(id),
  key text NOT NULL,
  value int NOT NULL,
  PRIMARY KEY (company_id, key)
);
CREATE OR REPLACE FUNCTION next_number(p_company uuid, p_key text) RETURNS int LANGUAGE sql AS $$
  INSERT INTO doc_counter (company_id, key, value) VALUES (p_company, p_key, 1)
  ON CONFLICT (company_id, key) DO UPDATE SET value = doc_counter.value + 1
  RETURNING value
$$;

CREATE OR REPLACE FUNCTION forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'posted % rows are immutable', TG_TABLE_NAME USING ERRCODE = 'P0001';
END $$;

-- ---------- catalog ------------------------------------------------------------
CREATE TABLE unit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES company(id),
  code text NOT NULL,
  name_ar text NOT NULL,
  name_fr text NOT NULL,
  UNIQUE (company_id, code)
);

CREATE TABLE product (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES company(id),
  type text NOT NULL CHECK (type IN ('RAW','PACKAGING','FINISHED','CONSUMABLE')),
  sku text,
  name_ar text NOT NULL,
  name_fr text NOT NULL,
  base_unit_id uuid NOT NULL REFERENCES unit(id),
  tracks_expiry boolean NOT NULL DEFAULT false,
  shelf_life_days int CHECK (shelf_life_days > 0),
  low_stock_threshold numeric(20,6),
  default_price numeric(20,2) CHECK (default_price >= 0),
  pack_size numeric(20,6) CHECK (pack_size > 0),
  search_text text GENERATED ALWAYS AS (norm_search(name_ar || ' ' || name_fr || ' ' || coalesce(sku, ''))) STORED,
  version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  archived_at timestamptz,
  UNIQUE (company_id, id)
);
CREATE UNIQUE INDEX product_sku ON product (company_id, lower(sku)) WHERE sku IS NOT NULL;
CREATE INDEX product_search_trgm ON product USING gin (search_text gin_trgm_ops);

-- Purchase units with exact conversion to the base unit: qty_base = qty * numerator / denominator.
CREATE TABLE product_unit (
  product_id uuid NOT NULL REFERENCES product(id),
  unit_id uuid NOT NULL REFERENCES unit(id),
  numerator numeric(20,6) NOT NULL CHECK (numerator > 0),
  denominator numeric(20,6) NOT NULL DEFAULT 1 CHECK (denominator > 0),
  PRIMARY KEY (product_id, unit_id)
);

CREATE TABLE supplier (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES company(id),
  name text NOT NULL,
  phone text,
  notes text,
  search_text text GENERATED ALWAYS AS (norm_search(name || ' ' || coalesce(phone, ''))) STORED,
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  UNIQUE (company_id, id)
);
CREATE INDEX supplier_search_trgm ON supplier USING gin (search_text gin_trgm_ops);

-- ---------- fleet & shops (needed by locations) ---------------------------------
CREATE TABLE lorry (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES company(id),
  factory_id uuid NOT NULL REFERENCES factory(id),
  code text NOT NULL,
  plate text,
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','MAINTENANCE','RETIRED')),
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, code)
);

CREATE TABLE driver_assignment (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES company(id),
  lorry_id uuid NOT NULL REFERENCES lorry(id),
  driver_id uuid NOT NULL REFERENCES app_user(id),
  valid_from timestamptz NOT NULL DEFAULT now(),
  valid_to timestamptz,
  created_by uuid REFERENCES app_user(id),
  CHECK (valid_to IS NULL OR valid_to > valid_from)
);
-- one active responsible driver per lorry, one active lorry per driver
CREATE UNIQUE INDEX driver_assignment_active_lorry ON driver_assignment (lorry_id) WHERE valid_to IS NULL;
CREATE UNIQUE INDEX driver_assignment_active_driver ON driver_assignment (driver_id) WHERE valid_to IS NULL;

CREATE TABLE shop (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES company(id),
  number int NOT NULL,
  name text,
  owner_name text,
  phone text,
  location_text text,
  notes text,
  visit_interval_days int NOT NULL DEFAULT 7 CHECK (visit_interval_days > 0),
  next_visit_on date,
  search_text text GENERATED ALWAYS AS (norm_search(
    coalesce(name, '') || ' ' || coalesce(owner_name, '') || ' ' || coalesce(phone, '') || ' ' || coalesce(location_text, '') || ' ' || lpad(number::text, 4, '0'))) STORED,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  archived_at timestamptz,
  UNIQUE (company_id, number),
  UNIQUE (company_id, id)
);
CREATE INDEX shop_search_trgm ON shop USING gin (search_text gin_trgm_ops);
CREATE INDEX shop_next_visit ON shop (company_id, next_visit_on);

CREATE TABLE shop_assignment (
  shop_id uuid NOT NULL REFERENCES shop(id),
  driver_id uuid NOT NULL REFERENCES app_user(id),
  assigned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, driver_id)
);

-- ---------- locations, lots, cost layers ----------------------------------------
CREATE TABLE stock_location (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES company(id),
  factory_id uuid NOT NULL REFERENCES factory(id),
  type text NOT NULL CHECK (type IN ('RAW','PACKAGING','FINISHED','QUARANTINE','LORRY','SHOP_CONSIGNMENT','TRANSIT','WIP')),
  name_ar text NOT NULL,
  name_fr text NOT NULL,
  lorry_id uuid REFERENCES lorry(id),
  shop_id uuid REFERENCES shop(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((type = 'LORRY') = (lorry_id IS NOT NULL AND shop_id IS NULL) OR (type = 'QUARANTINE' AND shop_id IS NULL)),
  CHECK ((type = 'SHOP_CONSIGNMENT') = (shop_id IS NOT NULL))
);
-- factory warehouses: one per type; each lorry: one LORRY and one QUARANTINE (returns aboard); one consignment location per shop and factory
CREATE UNIQUE INDEX stock_location_factory_type ON stock_location (factory_id, type) WHERE lorry_id IS NULL AND shop_id IS NULL;
CREATE UNIQUE INDEX stock_location_lorry ON stock_location (lorry_id, type) WHERE lorry_id IS NOT NULL;
CREATE UNIQUE INDEX stock_location_shop ON stock_location (shop_id, factory_id) WHERE shop_id IS NOT NULL;

CREATE TABLE lot (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES company(id),
  product_id uuid NOT NULL REFERENCES product(id),
  code text NOT NULL,
  manufactured_on date,
  expires_on date,
  source_type text NOT NULL,
  source_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (product_id, code)
);

CREATE TABLE cost_layer (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES company(id),
  product_id uuid NOT NULL REFERENCES product(id),
  lot_id uuid NOT NULL REFERENCES lot(id),
  source_type text NOT NULL,
  source_id uuid NOT NULL,
  original_qty numeric(20,6) NOT NULL CHECK (original_qty > 0),
  original_value numeric(20,2) NOT NULL CHECK (original_value >= 0),
  unit_cost numeric(20,8) NOT NULL CHECK (unit_cost >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER cost_layer_immutable BEFORE UPDATE OR DELETE ON cost_layer FOR EACH ROW EXECUTE FUNCTION forbid_change();

CREATE TABLE inventory_event (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES company(id),
  factory_id uuid NOT NULL REFERENCES factory(id),
  type text NOT NULL,
  source_type text NOT NULL,
  source_id uuid NOT NULL,
  business_date date NOT NULL,
  posted_at timestamptz NOT NULL DEFAULT now(),
  posted_by uuid NOT NULL REFERENCES app_user(id),
  reason text,
  UNIQUE (source_type, source_id, type)
);
CREATE TRIGGER inventory_event_immutable BEFORE UPDATE OR DELETE ON inventory_event FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- Source of truth for stock: every quantity and cost change. NULL from = enters the company, NULL to = leaves it.
CREATE TABLE stock_movement (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES company(id),
  event_id uuid NOT NULL REFERENCES inventory_event(id),
  product_id uuid NOT NULL REFERENCES product(id),
  lot_id uuid NOT NULL REFERENCES lot(id),
  layer_id uuid NOT NULL REFERENCES cost_layer(id),
  from_location_id uuid REFERENCES stock_location(id),
  to_location_id uuid REFERENCES stock_location(id),
  qty numeric(20,6) NOT NULL CHECK (qty > 0),
  value numeric(20,2) NOT NULL CHECK (value >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (from_location_id IS NOT NULL OR to_location_id IS NOT NULL),
  CHECK (from_location_id IS DISTINCT FROM to_location_id)
);
CREATE INDEX stock_movement_from ON stock_movement (from_location_id, created_at);
CREATE INDEX stock_movement_to ON stock_movement (to_location_id, created_at);
CREATE INDEX stock_movement_event ON stock_movement (event_id);
CREATE INDEX stock_movement_lot ON stock_movement (lot_id);
CREATE TRIGGER stock_movement_immutable BEFORE UPDATE OR DELETE ON stock_movement FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- Projection: quantity and value per location and cost layer. Never negative.
CREATE TABLE stock_balance (
  location_id uuid NOT NULL REFERENCES stock_location(id),
  layer_id uuid NOT NULL REFERENCES cost_layer(id),
  company_id uuid NOT NULL REFERENCES company(id),
  product_id uuid NOT NULL REFERENCES product(id),
  lot_id uuid NOT NULL REFERENCES lot(id),
  qty numeric(20,6) NOT NULL CHECK (qty >= 0),
  value numeric(20,2) NOT NULL CHECK (value >= 0),
  PRIMARY KEY (location_id, layer_id)
);
CREATE INDEX stock_balance_product ON stock_balance (location_id, product_id) WHERE qty > 0;

-- ---------- ledger --------------------------------------------------------------
CREATE TABLE account (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES company(id),
  code text NOT NULL,
  name_ar text NOT NULL,
  name_fr text NOT NULL,
  class text NOT NULL CHECK (class IN ('ASSET','LIABILITY','EQUITY','REVENUE','EXPENSE')),
  -- money accounts: where money physically or electronically sits
  kind text CHECK (kind IN ('CASHBOX','DRIVER_CUSTODY','WALLET','BANK')),
  system_key text,
  factory_id uuid REFERENCES factory(id),
  driver_id uuid REFERENCES app_user(id),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, code),
  CHECK (kind IS NULL OR class = 'ASSET'),
  CHECK ((kind = 'DRIVER_CUSTODY') = (driver_id IS NOT NULL))
);
CREATE UNIQUE INDEX account_system_key ON account (company_id, system_key) WHERE system_key IS NOT NULL;
CREATE UNIQUE INDEX account_driver_custody ON account (driver_id) WHERE driver_id IS NOT NULL;

CREATE TABLE journal_entry (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES company(id),
  factory_id uuid REFERENCES factory(id),
  source_type text NOT NULL,
  source_id uuid NOT NULL,
  purpose text NOT NULL,
  business_date date NOT NULL,
  memo text,
  posted_at timestamptz NOT NULL DEFAULT now(),
  posted_by uuid NOT NULL REFERENCES app_user(id),
  UNIQUE (source_type, source_id, purpose)
);
CREATE INDEX journal_entry_date ON journal_entry (company_id, business_date);
CREATE TRIGGER journal_entry_immutable BEFORE UPDATE OR DELETE ON journal_entry FOR EACH ROW EXECUTE FUNCTION forbid_change();

CREATE TABLE journal_line (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  entry_id uuid NOT NULL REFERENCES journal_entry(id),
  company_id uuid NOT NULL REFERENCES company(id),
  account_id uuid NOT NULL REFERENCES account(id),
  factory_id uuid REFERENCES factory(id),
  business_date date NOT NULL,
  debit numeric(20,2) NOT NULL DEFAULT 0 CHECK (debit >= 0),
  credit numeric(20,2) NOT NULL DEFAULT 0 CHECK (credit >= 0),
  party_type text CHECK (party_type IN ('SHOP','SUPPLIER','DRIVER')),
  party_id uuid,
  CHECK ((debit = 0) <> (credit = 0))
);
CREATE INDEX journal_line_account ON journal_line (account_id, business_date);
CREATE INDEX journal_line_party ON journal_line (party_type, party_id);
CREATE TRIGGER journal_line_immutable BEFORE UPDATE OR DELETE ON journal_line FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- Every entry balances, checked at commit.
CREATE OR REPLACE FUNCTION check_entry_balanced() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE d numeric; c numeric;
BEGIN
  SELECT coalesce(sum(debit), 0), coalesce(sum(credit), 0) INTO d, c FROM journal_line WHERE entry_id = NEW.entry_id;
  IF d <> c THEN
    RAISE EXCEPTION 'journal entry % is not balanced (debit %, credit %)', NEW.entry_id, d, c USING ERRCODE = 'P0001';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER journal_line_balanced AFTER INSERT ON journal_line
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_entry_balanced();

-- ---------- purchasing ----------------------------------------------------------
CREATE TABLE purchase (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES company(id),
  factory_id uuid NOT NULL REFERENCES factory(id),
  number text NOT NULL,
  supplier_id uuid REFERENCES supplier(id),
  business_date date NOT NULL,
  reference text,
  currency char(3) NOT NULL DEFAULT 'MRU',
  fx_rate numeric(20,8) NOT NULL DEFAULT 1 CHECK (fx_rate > 0),
  goods_value numeric(20,2) NOT NULL,
  landed_costs numeric(20,2) NOT NULL DEFAULT 0 CHECK (landed_costs >= 0),
  landed_basis text NOT NULL DEFAULT 'VALUE' CHECK (landed_basis IN ('VALUE','QTY')),
  total numeric(20,2) NOT NULL,
  paid_amount numeric(20,2) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  payment_account_id uuid REFERENCES account(id),
  notes text,
  status text NOT NULL DEFAULT 'POSTED' CHECK (status IN ('POSTED')),
  posted_at timestamptz NOT NULL DEFAULT now(),
  posted_by uuid NOT NULL REFERENCES app_user(id),
  search_text text NOT NULL DEFAULT '',
  UNIQUE (company_id, number),
  CHECK (paid_amount <= total)
);
CREATE INDEX purchase_date ON purchase (company_id, posted_at DESC);
CREATE INDEX purchase_search_trgm ON purchase USING gin (search_text gin_trgm_ops);

CREATE TABLE purchase_line (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_id uuid NOT NULL REFERENCES purchase(id),
  line_no int NOT NULL,
  product_id uuid NOT NULL REFERENCES product(id),
  location_id uuid NOT NULL REFERENCES stock_location(id),
  qty numeric(20,6) NOT NULL CHECK (qty > 0),
  unit_id uuid NOT NULL REFERENCES unit(id),
  qty_base numeric(20,6) NOT NULL CHECK (qty_base > 0),
  unit_price numeric(20,8) NOT NULL CHECK (unit_price >= 0),
  line_value numeric(20,2) NOT NULL,
  landed_value numeric(20,2) NOT NULL DEFAULT 0,
  layer_id uuid NOT NULL REFERENCES cost_layer(id),
  UNIQUE (purchase_id, line_no)
);

-- ---------- production ----------------------------------------------------------
CREATE TABLE production_batch (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES company(id),
  factory_id uuid NOT NULL REFERENCES factory(id),
  number text NOT NULL,
  business_date date NOT NULL,
  output_product_id uuid NOT NULL REFERENCES product(id),
  planned_qty numeric(20,6) CHECK (planned_qty > 0),
  good_qty numeric(20,6) NOT NULL CHECK (good_qty > 0),
  rejected_qty numeric(20,6) NOT NULL DEFAULT 0 CHECK (rejected_qty >= 0),
  abnormal_loss boolean NOT NULL DEFAULT false,
  input_value numeric(20,2) NOT NULL,
  output_value numeric(20,2) NOT NULL,
  abnormal_value numeric(20,2) NOT NULL DEFAULT 0,
  output_lot_id uuid NOT NULL REFERENCES lot(id),
  output_layer_id uuid NOT NULL REFERENCES cost_layer(id),
  reason text,
  notes text,
  posted_at timestamptz NOT NULL DEFAULT now(),
  posted_by uuid NOT NULL REFERENCES app_user(id),
  search_text text NOT NULL DEFAULT '',
  UNIQUE (company_id, number),
  CHECK (input_value = output_value + abnormal_value)
);
CREATE INDEX production_batch_date ON production_batch (company_id, posted_at DESC);

CREATE TABLE batch_input (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  batch_id uuid NOT NULL REFERENCES production_batch(id),
  product_id uuid NOT NULL REFERENCES product(id),
  location_id uuid NOT NULL REFERENCES stock_location(id),
  requested_qty numeric(20,6) NOT NULL CHECK (requested_qty > 0),
  value numeric(20,2) NOT NULL
);

-- ---------- distribution sessions ------------------------------------------------
CREATE TABLE distribution_session (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES company(id),
  factory_id uuid NOT NULL REFERENCES factory(id),
  number text NOT NULL,
  lorry_id uuid NOT NULL REFERENCES lorry(id),
  driver_id uuid NOT NULL REFERENCES app_user(id),
  business_date date NOT NULL,
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','CLOSED')),
  opened_at timestamptz NOT NULL DEFAULT now(),
  opened_by uuid NOT NULL REFERENCES app_user(id),
  closed_at timestamptz,
  UNIQUE (company_id, number)
);
CREATE UNIQUE INDEX distribution_session_open ON distribution_session (lorry_id) WHERE status = 'OPEN';

-- Load / unload documents (warehouse <-> lorry)
CREATE TABLE stock_transfer (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES company(id),
  factory_id uuid NOT NULL REFERENCES factory(id),
  number text NOT NULL,
  type text NOT NULL CHECK (type IN ('LOAD','UNLOAD','QUARANTINE_RELEASE','QUARANTINE_DISPOSE')),
  session_id uuid REFERENCES distribution_session(id),
  business_date date NOT NULL,
  reason text,
  total_qty numeric(20,6) NOT NULL,
  total_value numeric(20,2) NOT NULL,
  posted_at timestamptz NOT NULL DEFAULT now(),
  posted_by uuid NOT NULL REFERENCES app_user(id),
  UNIQUE (company_id, number)
);

-- ---------- sales: deliveries, consignment, visits, invoices ----------------------
CREATE TABLE delivery (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES company(id),
  factory_id uuid NOT NULL REFERENCES factory(id),
  number text NOT NULL,
  type text NOT NULL CHECK (type IN ('CONSIGNMENT','CREDIT','DIRECT')),
  session_id uuid NOT NULL REFERENCES distribution_session(id),
  shop_id uuid NOT NULL REFERENCES shop(id),
  driver_id uuid NOT NULL REFERENCES app_user(id),
  business_date date NOT NULL,
  next_visit_on date,
  total_value numeric(20,2) NOT NULL,
  posted_at timestamptz NOT NULL DEFAULT now(),
  posted_by uuid NOT NULL REFERENCES app_user(id),
  UNIQUE (company_id, number)
);
CREATE INDEX delivery_shop ON delivery (shop_id, posted_at);

CREATE TABLE delivery_line (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_id uuid NOT NULL REFERENCES delivery(id),
  product_id uuid NOT NULL REFERENCES product(id),
  qty numeric(20,6) NOT NULL CHECK (qty > 0),
  unit_price numeric(20,2) NOT NULL CHECK (unit_price >= 0),
  price_overridden boolean NOT NULL DEFAULT false
);

-- One row per delivery line and cost layer placed at a shop. remaining is derived.
CREATE TABLE consignment_position (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES company(id),
  factory_id uuid NOT NULL REFERENCES factory(id),
  shop_id uuid NOT NULL REFERENCES shop(id),
  delivery_line_id uuid NOT NULL REFERENCES delivery_line(id),
  product_id uuid NOT NULL REFERENCES product(id),
  lot_id uuid NOT NULL REFERENCES lot(id),
  layer_id uuid NOT NULL REFERENCES cost_layer(id),
  unit_price numeric(20,2) NOT NULL,
  delivered_qty numeric(20,6) NOT NULL CHECK (delivered_qty > 0),
  sold_qty numeric(20,6) NOT NULL DEFAULT 0 CHECK (sold_qty >= 0),
  returned_qty numeric(20,6) NOT NULL DEFAULT 0 CHECK (returned_qty >= 0),
  damaged_qty numeric(20,6) NOT NULL DEFAULT 0 CHECK (damaged_qty >= 0),
  delivered_at timestamptz NOT NULL DEFAULT now(),
  CHECK (sold_qty + returned_qty + damaged_qty <= delivered_qty)
);
CREATE INDEX consignment_position_open ON consignment_position (shop_id, product_id, delivered_at) WHERE sold_qty + returned_qty + damaged_qty < delivered_qty;

CREATE TABLE visit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES company(id),
  factory_id uuid NOT NULL REFERENCES factory(id),
  number text NOT NULL,
  shop_id uuid NOT NULL REFERENCES shop(id),
  driver_id uuid NOT NULL REFERENCES app_user(id),
  session_id uuid NOT NULL REFERENCES distribution_session(id),
  business_date date NOT NULL,
  next_visit_on date,
  sold_value numeric(20,2) NOT NULL DEFAULT 0,
  collected numeric(20,2) NOT NULL DEFAULT 0,
  notes text,
  posted_at timestamptz NOT NULL DEFAULT now(),
  posted_by uuid NOT NULL REFERENCES app_user(id),
  UNIQUE (company_id, number)
);
CREATE INDEX visit_shop ON visit (shop_id, posted_at);

CREATE TABLE visit_line (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  visit_id uuid NOT NULL REFERENCES visit(id),
  position_id uuid NOT NULL REFERENCES consignment_position(id),
  product_id uuid NOT NULL REFERENCES product(id),
  held_qty numeric(20,6) NOT NULL,
  sold_qty numeric(20,6) NOT NULL DEFAULT 0,
  returned_qty numeric(20,6) NOT NULL DEFAULT 0,
  damaged_qty numeric(20,6) NOT NULL DEFAULT 0
);

CREATE TABLE sales_invoice (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES company(id),
  factory_id uuid NOT NULL REFERENCES factory(id),
  number text NOT NULL,
  shop_id uuid NOT NULL REFERENCES shop(id),
  source_type text NOT NULL CHECK (source_type IN ('VISIT','DELIVERY')),
  source_id uuid NOT NULL,
  business_date date NOT NULL,
  total numeric(20,2) NOT NULL CHECK (total >= 0),
  cogs numeric(20,2) NOT NULL CHECK (cogs >= 0),
  paid numeric(20,2) NOT NULL DEFAULT 0 CHECK (paid >= 0),
  posted_at timestamptz NOT NULL DEFAULT now(),
  posted_by uuid NOT NULL REFERENCES app_user(id),
  UNIQUE (company_id, number),
  CHECK (paid <= total)
);
CREATE INDEX sales_invoice_open ON sales_invoice (shop_id, posted_at) WHERE paid < total;

CREATE TABLE invoice_line (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  invoice_id uuid NOT NULL REFERENCES sales_invoice(id),
  product_id uuid NOT NULL REFERENCES product(id),
  lot_id uuid NOT NULL REFERENCES lot(id),
  layer_id uuid NOT NULL REFERENCES cost_layer(id),
  position_id uuid REFERENCES consignment_position(id),
  qty numeric(20,6) NOT NULL CHECK (qty > 0),
  unit_price numeric(20,2) NOT NULL,
  amount numeric(20,2) NOT NULL,
  cogs numeric(20,2) NOT NULL
);

-- ---------- money ---------------------------------------------------------------
CREATE TABLE payment (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES company(id),
  factory_id uuid NOT NULL REFERENCES factory(id),
  number text NOT NULL,
  shop_id uuid NOT NULL REFERENCES shop(id),
  driver_id uuid REFERENCES app_user(id),
  visit_id uuid REFERENCES visit(id),
  account_id uuid NOT NULL REFERENCES account(id),
  amount numeric(20,2) NOT NULL CHECK (amount > 0),
  reference text,
  status text NOT NULL CHECK (status IN ('PENDING','VERIFIED','REJECTED')),
  business_date date NOT NULL,
  posted_at timestamptz NOT NULL DEFAULT now(),
  posted_by uuid NOT NULL REFERENCES app_user(id),
  verified_at timestamptz,
  verified_by uuid REFERENCES app_user(id),
  UNIQUE (company_id, number)
);
CREATE UNIQUE INDEX payment_reference ON payment (account_id, reference) WHERE reference IS NOT NULL AND status <> 'REJECTED';
CREATE INDEX payment_pending ON payment (company_id, posted_at) WHERE status = 'PENDING';

CREATE TABLE payment_allocation (
  payment_id uuid NOT NULL REFERENCES payment(id),
  invoice_id uuid NOT NULL REFERENCES sales_invoice(id),
  amount numeric(20,2) NOT NULL CHECK (amount > 0),
  PRIMARY KEY (payment_id, invoice_id)
);

CREATE TABLE cash_handover (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES company(id),
  factory_id uuid NOT NULL REFERENCES factory(id),
  number text NOT NULL,
  driver_id uuid NOT NULL REFERENCES app_user(id),
  from_account_id uuid NOT NULL REFERENCES account(id),
  to_account_id uuid NOT NULL REFERENCES account(id),
  amount numeric(20,2) NOT NULL CHECK (amount > 0),
  business_date date NOT NULL,
  notes text,
  posted_at timestamptz NOT NULL DEFAULT now(),
  posted_by uuid NOT NULL REFERENCES app_user(id),
  UNIQUE (company_id, number)
);

CREATE TABLE expense_category (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES company(id),
  name_ar text NOT NULL,
  name_fr text NOT NULL,
  account_id uuid NOT NULL REFERENCES account(id),
  archived_at timestamptz
);

CREATE TABLE expense (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES company(id),
  factory_id uuid REFERENCES factory(id),
  number text NOT NULL,
  category_id uuid NOT NULL REFERENCES expense_category(id),
  amount numeric(20,2) NOT NULL CHECK (amount > 0),
  account_id uuid NOT NULL REFERENCES account(id),
  payee text,
  reference text,
  notes text,
  business_date date NOT NULL,
  posted_at timestamptz NOT NULL DEFAULT now(),
  posted_by uuid NOT NULL REFERENCES app_user(id),
  search_text text NOT NULL DEFAULT '',
  UNIQUE (company_id, number)
);

CREATE TABLE asset (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES company(id),
  factory_id uuid NOT NULL REFERENCES factory(id),
  number text NOT NULL,
  name text NOT NULL,
  serial text,
  supplier_name text,
  cost numeric(20,2) NOT NULL CHECK (cost > 0),
  account_id uuid NOT NULL REFERENCES account(id),
  purchase_date date NOT NULL,
  status text NOT NULL DEFAULT 'IN_USE' CHECK (status IN ('IN_USE','MAINTENANCE','RETIRED')),
  posted_at timestamptz NOT NULL DEFAULT now(),
  posted_by uuid NOT NULL REFERENCES app_user(id),
  UNIQUE (company_id, number)
);

-- Posted documents are immutable (corrections come later as linked reversals).
CREATE TRIGGER purchase_immutable BEFORE UPDATE OR DELETE ON purchase FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER purchase_line_immutable BEFORE UPDATE OR DELETE ON purchase_line FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER production_batch_immutable BEFORE UPDATE OR DELETE ON production_batch FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER batch_input_immutable BEFORE UPDATE OR DELETE ON batch_input FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER stock_transfer_immutable BEFORE UPDATE OR DELETE ON stock_transfer FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER delivery_immutable BEFORE UPDATE OR DELETE ON delivery FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER delivery_line_immutable BEFORE UPDATE OR DELETE ON delivery_line FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER visit_immutable BEFORE UPDATE OR DELETE ON visit FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER visit_line_immutable BEFORE UPDATE OR DELETE ON visit_line FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER invoice_line_immutable BEFORE UPDATE OR DELETE ON invoice_line FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER payment_allocation_immutable BEFORE UPDATE OR DELETE ON payment_allocation FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER cash_handover_immutable BEFORE UPDATE OR DELETE ON cash_handover FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER expense_immutable BEFORE UPDATE OR DELETE ON expense FOR EACH ROW EXECUTE FUNCTION forbid_change();
-- sales_invoice.paid and payment.status are projections updated by posting code; their amounts are guarded:
CREATE OR REPLACE FUNCTION guard_invoice() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR NEW.total <> OLD.total OR NEW.cogs <> OLD.cogs OR NEW.shop_id <> OLD.shop_id THEN
    RAISE EXCEPTION 'posted invoice amounts are immutable' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER sales_invoice_guard BEFORE UPDATE OR DELETE ON sales_invoice FOR EACH ROW EXECUTE FUNCTION guard_invoice();
CREATE OR REPLACE FUNCTION guard_payment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR NEW.amount <> OLD.amount OR NEW.account_id <> OLD.account_id OR (OLD.status <> 'PENDING') THEN
    RAISE EXCEPTION 'posted payment is immutable' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER payment_guard BEFORE UPDATE OR DELETE ON payment FOR EACH ROW EXECUTE FUNCTION guard_payment();
