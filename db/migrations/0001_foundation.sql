-- 0001 foundation: company, factories, users, sessions, audit, idempotency, search helpers

CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS unaccent;

-- Keep identical to packages/shared/src/search.ts normSearch()
CREATE OR REPLACE FUNCTION norm_search(t text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT btrim(regexp_replace(lower(
    translate(
      regexp_replace(public.unaccent('public.unaccent'::regdictionary, coalesce(t, '')),
                     '[ً-ٰٟـ]', '', 'g'),
      'أإآٱىةؤئ', 'اااايهوي')
  ), '\s+', ' ', 'g'))
$$;

CREATE TABLE company (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  default_currency char(3) NOT NULL DEFAULT 'MRU',
  timezone text NOT NULL DEFAULT 'Africa/Nouakchott',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE factory (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES company(id),
  code text NOT NULL,
  name_ar text NOT NULL,
  name_fr text NOT NULL,
  location_text text,
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  UNIQUE (company_id, code),
  UNIQUE (company_id, id)
);

CREATE TABLE app_user (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES company(id),
  phone text NOT NULL UNIQUE,
  full_name text NOT NULL,
  role text NOT NULL CHECK (role IN ('OWNER','SUPER_ADMIN','ADMIN','DRIVER')),
  locale text NOT NULL DEFAULT 'ar' CHECK (locale IN ('ar','fr')),
  secret_hash text NOT NULL,
  failed_attempts int NOT NULL DEFAULT 0,
  lockout_count int NOT NULL DEFAULT 0,
  locked_until timestamptz,
  disabled_at timestamptz,
  search_text text GENERATED ALWAYS AS (norm_search(full_name || ' ' || phone)) STORED,
  version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, id)
);
CREATE INDEX app_user_search_trgm ON app_user USING gin (search_text gin_trgm_ops);

CREATE TABLE user_factory (
  company_id uuid NOT NULL,
  user_id uuid NOT NULL,
  factory_id uuid NOT NULL,
  PRIMARY KEY (user_id, factory_id),
  FOREIGN KEY (company_id, user_id) REFERENCES app_user(company_id, id),
  FOREIGN KEY (company_id, factory_id) REFERENCES factory(company_id, id)
);

CREATE TABLE user_permission (
  user_id uuid NOT NULL REFERENCES app_user(id),
  permission text NOT NULL,
  PRIMARY KEY (user_id, permission)
);

CREATE TABLE user_session (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES app_user(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  ip text,
  user_agent text
);
CREATE INDEX user_session_user ON user_session (user_id) WHERE revoked_at IS NULL;

CREATE TABLE audit_event (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES company(id),
  factory_id uuid REFERENCES factory(id),
  actor_id uuid REFERENCES app_user(id),
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text,
  before jsonb,
  after jsonb,
  ip text,
  user_agent text,
  search_text text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_event_company_time ON audit_event (company_id, created_at DESC, id DESC);
CREATE INDEX audit_event_search_trgm ON audit_event USING gin (search_text gin_trgm_ops);

-- audit rows are append-only
CREATE OR REPLACE FUNCTION forbid_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% on % is not allowed', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END $$;
CREATE TRIGGER audit_event_immutable BEFORE UPDATE OR DELETE ON audit_event
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

CREATE TABLE idempotency_key (
  company_id uuid NOT NULL REFERENCES company(id),
  key text NOT NULL,
  user_id uuid NOT NULL REFERENCES app_user(id),
  route text NOT NULL,
  request_hash text NOT NULL,
  status_code int NOT NULL,
  response jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, key)
);
