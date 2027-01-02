-- Base multiorganización y agenda (alcance del primer piloto).
-- Una migración aplicada no se edita: los cambios van en un archivo nuevo.

-- Roles de base de datos. Ninguno de los que usa la aplicación es dueño de tablas
-- ni puede saltear las políticas de seguridad por fila (RLS).
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['app_owner', 'app_api', 'app_worker', 'app_platform'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('CREATE ROLE %I NOLOGIN NOSUPERUSER NOBYPASSRLS', r);
    END IF;
  END LOOP;
  -- Quien migra puede no ser superusuario, como en Supabase: necesita actuar como dueño.
  EXECUTE format('GRANT app_owner TO %I', current_user);
END $$;

CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS unaccent WITH SCHEMA extensions;
GRANT USAGE ON SCHEMA extensions TO app_owner, app_api, app_worker, app_platform;

CREATE SCHEMA app AUTHORIZATION app_owner;
SET ROLE app_owner;
SET search_path = app, extensions;
-- Toda función nace ejecutable por PUBLIC; acá se concede una por una.
ALTER DEFAULT PRIVILEGES FOR ROLE app_owner REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
GRANT USAGE ON SCHEMA app TO app_api, app_worker, app_platform;

-- ───────────────────────── Tipos ─────────────────────────
CREATE TYPE platform_role       AS ENUM ('SUPER_ADMIN');
CREATE TYPE organization_role   AS ENUM ('OWNER', 'DOCTOR', 'RECEPTIONIST');
CREATE TYPE record_status       AS ENUM ('active', 'suspended');
CREATE TYPE booking_kind        AS ENUM ('appointment', 'block');
CREATE TYPE booking_origin      AS ENUM ('app', 'google');
CREATE TYPE completeness        AS ENUM ('basic', 'identified', 'complete');
CREATE TYPE confirmation_status AS ENUM ('not_requested', 'pending', 'confirmed', 'declined');
CREATE TYPE attention_status   AS ENUM
  ('scheduled', 'waiting', 'in_consultation', 'attended', 'no_show', 'cancelled');
-- «Sin seña» y «Señado».
CREATE TYPE deposit_status      AS ENUM ('pending', 'received');
CREATE TYPE contact_preference  AS ENUM ('whatsapp', 'call', 'none');
CREATE TYPE contact_permission  AS ENUM ('unknown', 'granted', 'denied');

-- ───────────────────────── Identidad global ─────────────────────────
CREATE TABLE users (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_subject text NOT NULL UNIQUE,           -- identificador del proveedor de acceso
  email        text NOT NULL,
  full_name    text NOT NULL,
  status       record_status NOT NULL DEFAULT 'active',
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_uq ON users (lower(email));

CREATE TABLE platform_role_assignments (
  user_id    uuid NOT NULL REFERENCES users,
  role       platform_role NOT NULL,
  granted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, role)
);

-- ───────────────────────── Organización ─────────────────────────
CREATE TABLE organizations (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug       text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{2,40}$'),
  name       text NOT NULL,
  time_zone  text NOT NULL DEFAULT 'America/La_Paz',
  currency   char(3) NOT NULL DEFAULT 'BOB',
  locale     text NOT NULL DEFAULT 'es-BO',
  status     record_status NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE organization_branding (
  organization_id uuid PRIMARY KEY REFERENCES organizations,
  display_name    text NOT NULL,
  tagline         text,
  theme           jsonb NOT NULL DEFAULT '{}',   -- colores y tipografías validados por la API
  assets          jsonb NOT NULL DEFAULT '{}'    -- claves de archivo de logos e iconos
);

CREATE TABLE organization_modules (
  organization_id  uuid NOT NULL REFERENCES organizations,
  module_key       text NOT NULL,                -- google_calendar, whatsapp, clinical…
  platform_allowed boolean NOT NULL DEFAULT false, -- lo decide SUPER_ADMIN
  org_enabled      boolean NOT NULL DEFAULT false, -- lo decide OWNER
  changed_by       uuid REFERENCES users,
  changed_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, module_key)
);

CREATE TABLE memberships (
  id              uuid NOT NULL DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations,
  user_id         uuid NOT NULL REFERENCES users,
  status          record_status NOT NULL DEFAULT 'active',
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, user_id)
);
CREATE INDEX memberships_user_idx ON memberships (user_id);

CREATE TABLE membership_roles (
  organization_id uuid NOT NULL,
  membership_id   uuid NOT NULL,
  role            organization_role NOT NULL,
  granted_by      uuid REFERENCES users,
  granted_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, membership_id, role),
  FOREIGN KEY (organization_id, membership_id) REFERENCES memberships
);

CREATE TABLE invitations (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations,
  email           text NOT NULL,
  roles           organization_role[] NOT NULL CHECK (cardinality(roles) > 0),
  token_hash      bytea NOT NULL UNIQUE,        -- nunca el token en claro
  invited_by      uuid NOT NULL REFERENCES users,
  expires_at      timestamptz NOT NULL,
  accepted_at     timestamptz
);

-- ───────────────────────── Contexto de la solicitud ─────────────────────────
-- La API abre una transacción y fija, con SET LOCAL, usuario y organización.
CREATE FUNCTION current_user_id() RETURNS uuid LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;
CREATE FUNCTION requested_org_id() RETURNS uuid LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('app.organization_id', true), '')::uuid $$;

-- Membresía vigente en la organización pedida, o NULL. Como NULL no es igual a nada,
-- sin contexto o con la membresía suspendida no se ve ninguna fila.
CREATE FUNCTION active_membership_id() RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT m.id
  FROM memberships m
  JOIN users u         ON u.id = m.user_id         AND u.status = 'active'
  JOIN organizations o ON o.id = m.organization_id AND o.status = 'active'
  WHERE m.organization_id = requested_org_id()
    AND m.user_id = current_user_id()
    AND m.status = 'active'
$$;
CREATE FUNCTION active_org_id() RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT requested_org_id() WHERE active_membership_id() IS NOT NULL
$$;
CREATE FUNCTION has_role(wanted organization_role) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM membership_roles r
                 WHERE r.organization_id = requested_org_id()
                   AND r.membership_id = active_membership_id()
                   AND r.role = wanted)
$$;
-- Organizaciones propias: alimenta el selector, antes de elegir una.
CREATE FUNCTION my_org_ids() RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT m.organization_id FROM memberships m
  JOIN organizations o ON o.id = m.organization_id AND o.status = 'active'
  JOIN users u ON u.id = m.user_id AND u.status = 'active'
  WHERE m.user_id = current_user_id() AND m.status = 'active'
$$;
CREATE FUNCTION is_super_admin() RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM platform_role_assignments p
                 JOIN users u ON u.id = p.user_id AND u.status = 'active'
                 WHERE p.user_id = current_user_id() AND p.role = 'SUPER_ADMIN')
$$;
-- Si el rol médico de una membresía pertenece a quien hace el pedido.
CREATE FUNCTION is_own_membership(m uuid) RETURNS boolean LANGUAGE sql STABLE
  AS $$ SELECT m = app.active_membership_id() $$;

GRANT EXECUTE ON FUNCTION current_user_id(), requested_org_id(), active_membership_id(),
  active_org_id(), has_role(organization_role), my_org_ids(), is_super_admin(),
  is_own_membership(uuid) TO app_api, app_worker, app_platform;

-- Único camino para crear una membresía. Exige el correo invitado y que quien
-- acepta no sea quien invitó: nadie se concede acceso a sí mismo.
CREATE FUNCTION accept_invitation(p_token_hash bytea) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, pg_temp AS $$
DECLARE inv invitations; m_id uuid;
BEGIN
  SELECT i.* INTO inv FROM invitations i
  JOIN users u ON u.id = current_user_id() AND u.status = 'active'
              AND lower(u.email) = lower(i.email)
  WHERE i.token_hash = p_token_hash AND i.accepted_at IS NULL AND i.expires_at > now()
    AND i.invited_by <> u.id
  FOR UPDATE OF i;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invitation_not_valid' USING ERRCODE = '42501';
  END IF;
  -- Una invitación no reactiva una membresía suspendida: eso lo decide el titular.
  INSERT INTO memberships (organization_id, user_id)
  VALUES (inv.organization_id, current_user_id())
  ON CONFLICT (organization_id, user_id) DO UPDATE SET user_id = excluded.user_id
  RETURNING id INTO m_id;
  INSERT INTO membership_roles (organization_id, membership_id, role, granted_by)
  SELECT inv.organization_id, m_id, unnest(inv.roles), inv.invited_by
  ON CONFLICT DO NOTHING;
  UPDATE invitations SET accepted_at = now() WHERE id = inv.id;
  RETURN inv.organization_id;
END $$;
GRANT EXECUTE ON FUNCTION accept_invitation(bytea) TO app_api;

-- ───────────────────────── Profesionales, catálogo y horarios ─────────────────────────
CREATE TABLE professionals (
  id              uuid NOT NULL DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations,
  membership_id   uuid,                         -- opcional: puede no tener usuario
  display_name    text NOT NULL,
  active          boolean NOT NULL DEFAULT true,
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, membership_id),
  FOREIGN KEY (organization_id, membership_id) REFERENCES memberships
);

CREATE TABLE services (
  id                   uuid NOT NULL DEFAULT gen_random_uuid(),
  organization_id      uuid NOT NULL REFERENCES organizations,
  name                 text NOT NULL,           -- nombre administrativo, visible en recepción
  default_duration_min integer NOT NULL CHECK (default_duration_min BETWEEN 5 AND 720),
  active               boolean NOT NULL DEFAULT true,
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, name)
);

-- Diccionario editable de abreviaturas («BTX»). Sin servicio = requiere contexto («TS»).
CREATE TABLE service_aliases (
  organization_id uuid NOT NULL REFERENCES organizations,
  alias           text NOT NULL,                -- ya normalizado
  service_id      uuid,
  UNIQUE NULLS NOT DISTINCT (organization_id, alias, service_id),
  FOREIGN KEY (organization_id, service_id) REFERENCES services
);

CREATE TABLE working_hours (
  id              uuid NOT NULL DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  professional_id uuid NOT NULL,
  weekday         smallint NOT NULL CHECK (weekday BETWEEN 1 AND 7),  -- ISO: 1 = lunes
  starts_at       time NOT NULL,                -- hora local de la organización
  ends_at         time NOT NULL CHECK (ends_at > starts_at),
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, professional_id) REFERENCES professionals
);

-- ───────────────────────── Pacientes (ficha administrativa) ─────────────────────────
CREATE FUNCTION normalize_text(t text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = extensions, pg_temp
  AS $$ SELECT lower(extensions.unaccent('extensions.unaccent'::regdictionary,
                     regexp_replace(trim(t), '\s+', ' ', 'g'))) $$;
GRANT EXECUTE ON FUNCTION normalize_text(text) TO app_api, app_worker;

CREATE TABLE patients (
  id                 uuid NOT NULL DEFAULT gen_random_uuid(),
  organization_id    uuid NOT NULL REFERENCES organizations,
  first_name         text NOT NULL CHECK (trim(first_name) <> ''),
  last_name          text,
  phone              text,                      -- como se escribió
  phone_e164         text CHECK (phone_e164 ~ '^\+[1-9][0-9]{6,14}$'),
  email              text,
  birth_date         date,
  admin_note         text,                      -- nunca información clínica
  contact_permission contact_permission NOT NULL DEFAULT 'unknown',
  contact_permission_at timestamptz,
  search_name        text GENERATED ALWAYS AS
                       (normalize_text(first_name || ' ' || coalesce(last_name, ''))) STORED,
  phone_digits       text GENERATED ALWAYS AS
                       (regexp_replace(coalesce(phone_e164, phone, ''), '\D', '', 'g')) STORED,
  archived_at        timestamptz,
  version            integer NOT NULL DEFAULT 1,
  created_by         uuid REFERENCES users,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id)
);
-- El teléfono NO es único: hay teléfonos compartidos y homónimos.
CREATE INDEX patients_name_idx  ON patients USING gin (search_name extensions.gin_trgm_ops);
CREATE INDEX patients_phone_idx ON patients USING gin (phone_digits extensions.gin_trgm_ops);

-- ───────────────────────── Turnos y bloqueos ─────────────────────────
-- Una sola tabla para que la base impida superponer un turno con un bloqueo.
CREATE TABLE appointment_counters (
  organization_id uuid PRIMARY KEY REFERENCES organizations,
  last_number     bigint NOT NULL
);

CREATE TABLE appointments (
  id              uuid NOT NULL DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations,
  number          bigint NOT NULL,              -- visible: «Turno 00452»
  kind            booking_kind NOT NULL DEFAULT 'appointment',
  professional_id uuid NOT NULL,                -- provisorio hasta completar el turno
  starts_at       timestamptz NOT NULL,
  ends_at         timestamptz NOT NULL CHECK (ends_at > starts_at),
  original_text   text,                         -- «María Botox»: no se pisa nunca
  admin_note      text,
  patient_id      uuid,
  service_id      uuid,
  completed_at    timestamptz,                  -- validación humana de paciente y servicio
  completed_by    uuid REFERENCES users,
  completeness    completeness GENERATED ALWAYS AS (
                    CASE WHEN kind = 'block' THEN NULL
                         WHEN completed_at IS NOT NULL THEN 'complete'::completeness
                         WHEN patient_id IS NOT NULL THEN 'identified'::completeness
                         ELSE 'basic'::completeness END) STORED,
  confirmation    confirmation_status NOT NULL DEFAULT 'not_requested',
  attention      attention_status NOT NULL DEFAULT 'scheduled',
  contact_preference contact_preference,        -- lo que indicó la paciente al reservar
  deposit         deposit_status NOT NULL DEFAULT 'pending',
  deposit_recorded_at timestamptz,              -- cuándo se marcó como señado
  deposit_recorded_by uuid REFERENCES users,
  deposit_amount_cents integer CHECK (deposit_amount_cents > 0),  -- moneda de la organización
  origin          booking_origin NOT NULL DEFAULT 'app',
  -- Solo para reservas importadas que llegan encimadas: se guardan y quedan en revisión.
  overlap_review  boolean NOT NULL DEFAULT false,
  schedule_version integer NOT NULL DEFAULT 1,  -- sube solo si cambia el horario
  version         integer NOT NULL DEFAULT 1,   -- sube con cualquier cambio
  created_by      uuid REFERENCES users,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_by      uuid REFERENCES users,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, number),
  FOREIGN KEY (organization_id, professional_id) REFERENCES professionals,
  FOREIGN KEY (organization_id, patient_id)      REFERENCES patients,
  FOREIGN KEY (organization_id, service_id)      REFERENCES services,
  CONSTRAINT block_has_no_patient CHECK
    (kind = 'appointment' OR (patient_id IS NULL AND service_id IS NULL
                              AND completed_at IS NULL AND confirmation = 'not_requested'
                              AND deposit = 'pending')),
  CONSTRAINT complete_has_data CHECK
    (completed_at IS NULL OR (patient_id IS NOT NULL AND service_id IS NOT NULL)),
  CONSTRAINT deposit_has_record CHECK
    ((deposit = 'received') = (deposit_recorded_at IS NOT NULL)),
  -- Se puede señar sin anotar el monto, pero no anotar un monto sin seña.
  CONSTRAINT amount_needs_deposit CHECK
    (deposit_amount_cents IS NULL OR deposit = 'received'),
  CONSTRAINT no_double_booking EXCLUDE USING gist (
    organization_id WITH =, professional_id WITH =,
    tstzrange(starts_at, ends_at, '[)') WITH &&)
    WHERE (attention <> 'cancelled' AND NOT overlap_review)
);
CREATE INDEX appointments_day_idx     ON appointments (organization_id, starts_at);
CREATE INDEX appointments_patient_idx ON appointments (organization_id, patient_id, starts_at DESC);
CREATE INDEX appointments_pending_idx ON appointments (organization_id, starts_at)
  WHERE completed_at IS NULL AND kind = 'appointment' AND attention <> 'cancelled';

CREATE FUNCTION assign_appointment_number() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, pg_temp AS $$
BEGIN
  INSERT INTO appointment_counters AS c VALUES (NEW.organization_id, 1)
  ON CONFLICT (organization_id) DO UPDATE SET last_number = c.last_number + 1
  RETURNING last_number INTO NEW.number;
  RETURN NEW;
END $$;
CREATE TRIGGER appointments_number BEFORE INSERT ON appointments
  FOR EACH ROW EXECUTE FUNCTION assign_appointment_number();

CREATE FUNCTION guard_appointment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Una persona no puede usar la marca de revisión para forzar una doble reserva.
  IF NEW.overlap_review AND current_user <> 'app_worker'
     AND (TG_OP = 'INSERT' OR NOT OLD.overlap_review) THEN
    RAISE EXCEPTION 'overlap_review_is_import_only' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.original_text IS DISTINCT FROM OLD.original_text AND OLD.original_text IS NOT NULL THEN
      RAISE EXCEPTION 'original_text_is_immutable' USING ERRCODE = '23514';
    END IF;
    NEW.number := OLD.number;
    NEW.version := OLD.version + 1;
    NEW.updated_at := now();
    NEW.schedule_version := OLD.schedule_version
      + ((NEW.starts_at, NEW.ends_at) IS DISTINCT FROM (OLD.starts_at, OLD.ends_at))::int;
    -- La confirmación era de otra persona: no se hereda.
    IF OLD.patient_id IS NOT NULL AND NEW.patient_id IS DISTINCT FROM OLD.patient_id THEN
      NEW.confirmation := 'not_requested';
    -- Confirmó otro horario: hay que volver a preguntar.
    ELSIF NEW.starts_at <> OLD.starts_at AND OLD.confirmation = 'confirmed' THEN
      NEW.confirmation := 'pending';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER appointments_guard BEFORE INSERT OR UPDATE ON appointments
  FOR EACH ROW EXECUTE FUNCTION guard_appointment();

CREATE FUNCTION bump_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.version := OLD.version + 1;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER patients_version BEFORE UPDATE ON patients
  FOR EACH ROW EXECUTE FUNCTION bump_version();

-- ───────────────────────── Auditoría, reintentos y eventos ─────────────────────────
CREATE TABLE audit_events (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id uuid REFERENCES organizations,  -- NULL: acción de plataforma
  actor_user_id   uuid REFERENCES users,          -- NULL: proceso automático
  source          text NOT NULL CHECK (source IN ('app', 'google', 'whatsapp', 'system')),
  action          text NOT NULL,                  -- appointments.reschedule…
  resource_type   text NOT NULL,
  resource_id     uuid,
  -- Datos administrativos: antes y después. Datos clínicos: solo nombres de campos.
  changes         jsonb NOT NULL DEFAULT '{}',
  request_id      uuid,
  occurred_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_resource_idx ON audit_events (organization_id, resource_type, resource_id, occurred_at);

CREATE TABLE idempotency_keys (
  organization_id uuid NOT NULL REFERENCES organizations,
  user_id         uuid NOT NULL REFERENCES users,
  key             uuid NOT NULL,
  request_hash    bytea NOT NULL,                 -- misma clave con otro cuerpo = error
  status_code     smallint,                       -- NULL mientras se procesa
  resource_id     uuid,                           -- se relee; no se guarda la respuesta
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, user_id, key)
);

CREATE TABLE domain_events (
  id              uuid NOT NULL DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations,
  type            text NOT NULL,                  -- AppointmentCreated…
  aggregate_id    uuid NOT NULL,
  payload         jsonb NOT NULL DEFAULT '{}',    -- identificadores y versión, sin datos personales
  occurred_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id)
);
-- Una entrega por módulo: cada integración reintenta sin afectar a las otras.
CREATE TABLE event_deliveries (
  organization_id uuid NOT NULL,
  event_id        uuid NOT NULL,
  module_key      text NOT NULL,
  status          text NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending', 'processing', 'done', 'failed', 'discarded')),
  attempts        integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error      text,
  PRIMARY KEY (organization_id, event_id, module_key),
  FOREIGN KEY (organization_id, event_id) REFERENCES domain_events
);
CREATE INDEX deliveries_due_idx ON event_deliveries (next_attempt_at)
  WHERE status IN ('pending', 'processing');

-- Se llama en la misma transacción que guarda el turno.
CREATE FUNCTION emit_event(p_type text, p_aggregate uuid, p_payload jsonb) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, pg_temp AS $$
DECLARE e uuid; org uuid := active_org_id();
BEGIN
  IF org IS NULL THEN RAISE EXCEPTION 'no_active_organization' USING ERRCODE = '42501'; END IF;
  INSERT INTO domain_events (organization_id, type, aggregate_id, payload)
  VALUES (org, p_type, p_aggregate, p_payload) RETURNING id INTO e;
  INSERT INTO event_deliveries (organization_id, event_id, module_key)
  SELECT org, e, module_key FROM organization_modules
  WHERE organization_id = org AND platform_allowed AND org_enabled;
  RETURN e;
END $$;
GRANT EXECUTE ON FUNCTION emit_event(text, uuid, jsonb) TO app_api;

-- El trabajador toma tareas de cualquier organización, pero solo recibe identificadores.
-- Después fija esa organización y procesa dentro de sus límites. Si se cae, la tarea
-- vuelve a estar disponible al vencer la reserva de 5 minutos.
CREATE FUNCTION claim_deliveries(p_limit integer)
  RETURNS TABLE (organization_id uuid, event_id uuid, module_key text)
  LANGUAGE sql SECURITY DEFINER SET search_path = app, pg_temp AS $$
  UPDATE event_deliveries d
  SET status = 'processing', attempts = d.attempts + 1,
      next_attempt_at = now() + interval '5 minutes'
  WHERE (d.organization_id, d.event_id, d.module_key) IN (
    SELECT q.organization_id, q.event_id, q.module_key
    FROM event_deliveries q
    JOIN organization_modules m USING (organization_id, module_key)
    JOIN organizations o ON o.id = q.organization_id AND o.status = 'active'
    WHERE q.status IN ('pending', 'processing') AND q.next_attempt_at <= now()
      AND m.platform_allowed AND m.org_enabled
    ORDER BY q.next_attempt_at LIMIT p_limit
    FOR UPDATE OF q SKIP LOCKED)
  RETURNING d.organization_id, d.event_id, d.module_key
$$;
GRANT EXECUTE ON FUNCTION claim_deliveries(integer) TO app_worker;

-- ───────────────────────── Políticas por fila ─────────────────────────
DO $$
DECLARE t text;
BEGIN
  -- RLS activa en todas las tablas: una tabla sin política no devuelve filas.
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'app' LOOP
    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;

  -- Datos operativos: cualquier integrante activo; la matriz fina la aplica la API.
  FOREACH t IN ARRAY ARRAY['patients', 'appointments', 'service_aliases'] LOOP
    EXECUTE format($p$CREATE POLICY org_member ON app.%I TO app_api
      USING (organization_id = (SELECT app.active_org_id()))
      WITH CHECK (organization_id = (SELECT app.active_org_id()))$p$, t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON app.%I TO app_api', t);
  END LOOP;

  -- Configuración: la lee el equipo, la cambia solo el titular.
  FOREACH t IN ARRAY ARRAY['professionals', 'services', 'working_hours', 'organization_branding'] LOOP
    EXECUTE format($p$CREATE POLICY org_read ON app.%I FOR SELECT TO app_api
      USING (organization_id = (SELECT app.active_org_id()))$p$, t);
    EXECUTE format($p$CREATE POLICY owner_write ON app.%I TO app_api
      USING (organization_id = (SELECT app.active_org_id()) AND (SELECT app.has_role('OWNER')))
      WITH CHECK (organization_id = (SELECT app.active_org_id()) AND (SELECT app.has_role('OWNER')))$p$, t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON app.%I TO app_api', t);
  END LOOP;
  GRANT DELETE ON app.working_hours, app.service_aliases TO app_api;

  -- Trabajador: solo la organización fijada para la tarea en curso.
  FOREACH t IN ARRAY ARRAY['patients', 'appointments', 'professionals', 'services',
                           'service_aliases', 'domain_events', 'event_deliveries'] LOOP
    EXECUTE format($p$CREATE POLICY worker_org ON app.%I TO app_worker
      USING (organization_id = app.requested_org_id())
      WITH CHECK (organization_id = app.requested_org_id())$p$, t);
    EXECUTE format('GRANT SELECT ON app.%I TO app_worker', t);
  END LOOP;
  GRANT INSERT, UPDATE ON app.appointments TO app_worker;
  GRANT UPDATE ON app.event_deliveries TO app_worker;
END $$;

-- Identidad y equipo
CREATE POLICY self_or_team ON users FOR SELECT TO app_api USING (
  id = (SELECT current_user_id())
  OR id IN (SELECT m.user_id FROM memberships m WHERE m.organization_id = (SELECT active_org_id())));
GRANT SELECT ON users TO app_api;

CREATE POLICY own_orgs ON organizations FOR SELECT TO app_api
  USING (id IN (SELECT my_org_ids()));
GRANT SELECT ON organizations TO app_api;

CREATE POLICY own_or_team ON memberships FOR SELECT TO app_api USING (
  user_id = (SELECT current_user_id()) OR organization_id = (SELECT active_org_id()));
CREATE POLICY owner_update ON memberships FOR UPDATE TO app_api
  USING (organization_id = (SELECT active_org_id()) AND (SELECT has_role('OWNER')));
GRANT SELECT, UPDATE (status) ON memberships TO app_api;

CREATE POLICY own_or_team ON membership_roles FOR SELECT TO app_api USING (
  organization_id = (SELECT active_org_id())
  OR (organization_id, membership_id) IN
     (SELECT m.organization_id, m.id FROM memberships m WHERE m.user_id = (SELECT current_user_id())));
-- El titular asigna roles a su equipo, nunca a sí mismo.
CREATE POLICY owner_grants ON membership_roles FOR INSERT TO app_api WITH CHECK (
  organization_id = (SELECT active_org_id()) AND (SELECT has_role('OWNER'))
  AND NOT is_own_membership(membership_id));
CREATE POLICY owner_revokes ON membership_roles FOR DELETE TO app_api USING (
  organization_id = (SELECT active_org_id()) AND (SELECT has_role('OWNER'))
  AND NOT is_own_membership(membership_id));
GRANT SELECT, INSERT, DELETE ON membership_roles TO app_api;

CREATE POLICY owner_invites ON invitations TO app_api
  USING (organization_id = (SELECT active_org_id()) AND (SELECT has_role('OWNER')))
  WITH CHECK (organization_id = (SELECT active_org_id()) AND (SELECT has_role('OWNER'))
              AND invited_by = (SELECT current_user_id()));
GRANT SELECT, INSERT ON invitations TO app_api;

CREATE POLICY org_read ON organization_modules FOR SELECT TO app_api
  USING (organization_id = (SELECT active_org_id()));
CREATE POLICY owner_toggle ON organization_modules FOR UPDATE TO app_api
  USING (organization_id = (SELECT active_org_id()) AND (SELECT has_role('OWNER')));
GRANT SELECT, UPDATE (org_enabled, changed_by, changed_at) ON organization_modules TO app_api;

-- Auditoría: se agrega, no se edita ni se borra. La consulta el titular.
CREATE POLICY audit_insert ON audit_events FOR INSERT TO app_api WITH CHECK (
  organization_id = (SELECT active_org_id()) AND actor_user_id = (SELECT current_user_id()));
CREATE POLICY audit_owner_read ON audit_events FOR SELECT TO app_api USING (
  organization_id = (SELECT active_org_id()) AND (SELECT has_role('OWNER')));
CREATE POLICY audit_worker ON audit_events FOR INSERT TO app_worker WITH CHECK (
  organization_id = requested_org_id() AND actor_user_id IS NULL);
GRANT SELECT, INSERT ON audit_events TO app_api;
GRANT INSERT ON audit_events TO app_worker;

CREATE POLICY own_keys ON idempotency_keys TO app_api
  USING (organization_id = (SELECT active_org_id()) AND user_id = (SELECT current_user_id()))
  WITH CHECK (organization_id = (SELECT active_org_id()) AND user_id = (SELECT current_user_id()));
GRANT SELECT, INSERT, UPDATE ON idempotency_keys TO app_api;

-- Plataforma: instituciones, módulos e invitación al titular. Sin ningún permiso sobre
-- pacientes, turnos ni datos clínicos.
CREATE POLICY platform_orgs ON organizations TO app_platform
  USING ((SELECT is_super_admin())) WITH CHECK ((SELECT is_super_admin()));
CREATE POLICY platform_modules ON organization_modules TO app_platform
  USING ((SELECT is_super_admin())) WITH CHECK ((SELECT is_super_admin()));
CREATE POLICY platform_invites ON invitations TO app_platform
  USING ((SELECT is_super_admin()))
  WITH CHECK ((SELECT is_super_admin()) AND invited_by = (SELECT current_user_id())
              AND 'OWNER' = ANY (roles));
CREATE POLICY platform_audit ON audit_events FOR INSERT TO app_platform
  WITH CHECK ((SELECT is_super_admin()) AND actor_user_id = (SELECT current_user_id()));
GRANT SELECT, INSERT, UPDATE ON organizations, organization_modules TO app_platform;
GRANT SELECT, INSERT ON invitations TO app_platform;
GRANT INSERT ON audit_events TO app_platform;

RESET ROLE;
