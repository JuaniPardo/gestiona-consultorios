-- Diseño de referencia: conexión con Google (y lectura de otros calendarios).
-- El calendario que crea la app ya se lee y se escribe (server/migrations/0006 y 0007), con tablas propias (google_*).
-- Lo de acá es lo que falta: otros calendarios, como el personal. Pide un permiso de Google más amplio. Al construirlo,
-- adaptarlo a esas tablas en vez de crear connections y calendar_links.
-- Se agrega sobre 01 al habilitar el módulo; la agenda interna funciona sin esto.
SET ROLE app_owner;
SET search_path = app, extensions;

CREATE TYPE availability_effect AS ENUM ('block', 'warn', 'inform', 'ignore');
CREATE TYPE export_profile      AS ENUM ('private', 'reduced');
CREATE TYPE sync_status         AS ENUM ('synced', 'pending', 'error', 'conflict', 'unlinked');

CREATE TABLE connections (
  id              uuid NOT NULL DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations,
  provider        text NOT NULL CHECK (provider IN ('google', 'icloud')),
  owner_user_id   uuid NOT NULL REFERENCES users,
  status          text NOT NULL DEFAULT 'connected'
                    CHECK (status IN ('connected', 'needs_reauth', 'disconnected')),
  secret_ref      text,              -- referencia al gestor de secretos, nunca el token
  last_sync_at    timestamptz,
  PRIMARY KEY (organization_id, id)
);

-- Visibilidad, efecto y escritura son independientes (AG-02).
CREATE TABLE external_calendars (
  id              uuid NOT NULL DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  connection_id   uuid NOT NULL,
  external_id     text NOT NULL,
  name            text NOT NULL,
  professional_id uuid,              -- a quién ocupa; también asigna las reservas importadas
  visible         boolean NOT NULL DEFAULT false,
  effect          availability_effect NOT NULL DEFAULT 'ignore',
  is_booking_calendar boolean NOT NULL DEFAULT false,  -- sus eventos son turnos
  write_enabled   boolean NOT NULL DEFAULT false,
  export_profile  export_profile NOT NULL DEFAULT 'reduced',
  sync_token      text,
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, connection_id, external_id),
  FOREIGN KEY (organization_id, connection_id)   REFERENCES connections,
  FOREIGN KEY (organization_id, professional_id) REFERENCES professionals,
  CHECK (is_booking_calendar OR NOT write_enabled),
  CHECK (NOT is_booking_calendar OR professional_id IS NOT NULL)
);

CREATE TABLE calendar_links (
  id                   uuid NOT NULL DEFAULT gen_random_uuid(),
  organization_id      uuid NOT NULL,
  calendar_id          uuid NOT NULL,        -- ya identifica la conexión
  external_event_id    text NOT NULL,
  occurrence_key       text NOT NULL DEFAULT '',  -- originalStartTime si es recurrente
  appointment_id       uuid NOT NULL,
  etag                 text,
  original_title       text,                 -- se conserva aunque Google muestre la versión reducida
  original_description text,
  last_common          jsonb NOT NULL DEFAULT '{}',  -- base para comparar ambos lados
  status               sync_status NOT NULL DEFAULT 'pending',
  last_error           text,
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, calendar_id, external_event_id, occurrence_key),
  FOREIGN KEY (organization_id, calendar_id)    REFERENCES external_calendars,
  FOREIGN KEY (organization_id, appointment_id) REFERENCES appointments
);
-- Un turno tiene, como mucho, un evento vinculado activo.
CREATE UNIQUE INDEX calendar_links_active_uq ON calendar_links (organization_id, appointment_id)
  WHERE status <> 'unlinked';

-- Calendarios que solo ocupan o advierten. El equipo ve el intervalo; el título, su dueño.
CREATE TABLE external_busy (
  id              uuid NOT NULL DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  calendar_id     uuid NOT NULL,
  external_event_id text NOT NULL,
  occurrence_key  text NOT NULL DEFAULT '',
  starts_at       timestamptz NOT NULL,
  ends_at         timestamptz NOT NULL CHECK (ends_at >= starts_at),
  title           text,              -- solo de calendarios compartidos; NULL = «Compromiso»
  -- «Completar turnos»: un evento suelto del consultorio es un bloqueo o pasa a ser un turno.
  classified_as_block boolean NOT NULL DEFAULT false,
  converted_appointment_id uuid,
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, calendar_id, external_event_id, occurrence_key),
  FOREIGN KEY (organization_id, calendar_id) REFERENCES external_calendars,
  FOREIGN KEY (organization_id, converted_appointment_id) REFERENCES appointments,
  CHECK (NOT (classified_as_block AND converted_appointment_id IS NOT NULL))
);
CREATE INDEX external_busy_range_idx ON external_busy
  USING gist (organization_id, tstzrange(starts_at, ends_at, '[)'));
CREATE TABLE external_busy_private (
  organization_id uuid NOT NULL,
  busy_id         uuid NOT NULL,
  owner_user_id   uuid NOT NULL REFERENCES users,
  title           text NOT NULL,
  PRIMARY KEY (organization_id, busy_id),
  FOREIGN KEY (organization_id, busy_id) REFERENCES external_busy ON DELETE CASCADE
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['connections', 'external_calendars', 'calendar_links',
                           'external_busy', 'external_busy_private'] LOOP
    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY worker_org ON app.%I TO app_worker
      USING (organization_id = app.requested_org_id())
      WITH CHECK (organization_id = app.requested_org_id())$p$, t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON app.%I TO app_worker', t);
  END LOOP;
  -- Las copias externas se pueden reconstruir: son lo único que el trabajador borra.
  GRANT DELETE ON app.external_busy TO app_worker;

  FOREACH t IN ARRAY ARRAY['external_calendars', 'calendar_links', 'external_busy'] LOOP
    EXECUTE format($p$CREATE POLICY org_read ON app.%I FOR SELECT TO app_api
      USING (organization_id = (SELECT app.active_org_id()))$p$, t);
    EXECUTE format('GRANT SELECT ON app.%I TO app_api', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['connections', 'external_calendars'] LOOP
    EXECUTE format($p$CREATE POLICY owner_write ON app.%I TO app_api
      USING (organization_id = (SELECT app.active_org_id()) AND (SELECT app.has_role('OWNER')))
      WITH CHECK (organization_id = (SELECT app.active_org_id()) AND (SELECT app.has_role('OWNER')))$p$, t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON app.%I TO app_api', t);
  END LOOP;
END $$;
CREATE POLICY org_classifies ON external_busy FOR UPDATE TO app_api
  USING (organization_id = (SELECT active_org_id()));
GRANT UPDATE (classified_as_block, converted_appointment_id) ON external_busy TO app_api;
CREATE POLICY title_owner_only ON external_busy_private FOR SELECT TO app_api USING (
  organization_id = (SELECT active_org_id()) AND owner_user_id = (SELECT current_user_id()));
GRANT SELECT ON external_busy_private TO app_api;

RESET ROLE;
