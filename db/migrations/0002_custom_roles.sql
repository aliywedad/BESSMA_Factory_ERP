-- 0002 custom roles: remove the OWNER built-in role; permissions now come from configurable roles.

-- Former owners become admins; their access is defined by the roles assigned to them.
UPDATE app_user SET role = 'ADMIN' WHERE role = 'OWNER';
ALTER TABLE app_user DROP CONSTRAINT app_user_role_check;
ALTER TABLE app_user ADD CONSTRAINT app_user_role_check CHECK (role IN ('SUPER_ADMIN','ADMIN','DRIVER'));

CREATE TABLE custom_role (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES company(id),
  name_ar text NOT NULL,
  name_fr text NOT NULL,
  applies_to text NOT NULL CHECK (applies_to IN ('ADMIN','DRIVER')),
  search_text text GENERATED ALWAYS AS (norm_search(name_ar || ' ' || name_fr)) STORED,
  version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  UNIQUE (company_id, id)
);
CREATE UNIQUE INDEX custom_role_name_ar ON custom_role (company_id, lower(name_ar)) WHERE archived_at IS NULL;
CREATE UNIQUE INDEX custom_role_name_fr ON custom_role (company_id, lower(name_fr)) WHERE archived_at IS NULL;
CREATE INDEX custom_role_search_trgm ON custom_role USING gin (search_text gin_trgm_ops);

CREATE TABLE custom_role_permission (
  role_id uuid NOT NULL REFERENCES custom_role(id),
  permission text NOT NULL,
  PRIMARY KEY (role_id, permission)
);

CREATE TABLE user_custom_role (
  company_id uuid NOT NULL,
  user_id uuid NOT NULL,
  role_id uuid NOT NULL,
  assigned_by uuid REFERENCES app_user(id),
  assigned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, role_id),
  FOREIGN KEY (company_id, user_id) REFERENCES app_user(company_id, id),
  FOREIGN KEY (company_id, role_id) REFERENCES custom_role(company_id, id)
);
CREATE INDEX user_custom_role_role ON user_custom_role (role_id);

-- A role only applies to accounts of its kind (driver roles never reach admins, and vice versa).
CREATE OR REPLACE FUNCTION check_user_custom_role() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE u_role text; r_target text;
BEGIN
  SELECT role INTO u_role FROM app_user WHERE id = NEW.user_id;
  SELECT applies_to INTO r_target FROM custom_role WHERE id = NEW.role_id;
  IF u_role = 'SUPER_ADMIN' OR u_role IS DISTINCT FROM r_target THEN
    RAISE EXCEPTION 'role % cannot be assigned to a % account', NEW.role_id, u_role USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER user_custom_role_kind BEFORE INSERT OR UPDATE ON user_custom_role
  FOR EACH ROW EXECUTE FUNCTION check_user_custom_role();

DROP TABLE user_permission;
