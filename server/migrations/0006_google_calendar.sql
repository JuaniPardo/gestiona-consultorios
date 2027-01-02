-- Google Calendar, primera parte: los turnos de la app aparecen en un calendario propio de Google.
-- Todavía no se lee nada de lo que se escribe en Google: eso sigue como diseño en docs/backend/sql/02.
GRANT app_worker TO app_gateway;

SET ROLE app_owner;
SET search_path = app, extensions;

-- Una por agenda. Al volver a conectar se reutiliza la misma fila.
CREATE TABLE google_connections (
  id              uuid NOT NULL DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  professional_id uuid NOT NULL,
  connected_by    uuid NOT NULL REFERENCES users,
  status          text NOT NULL CHECK (status IN ('connected', 'needs_reconnect', 'disconnected')),
  google_subject  text NOT NULL,                -- cuenta de Google, puede no ser la que usa para ingresar
  google_email    text NOT NULL,
  calendar_id     text NOT NULL,
  calendar_name   text NOT NULL,
  -- Qué nombre se ve en Google: «María F. · Pendiente» o «Turno reservado».
  profile         text NOT NULL CHECK (profile IN ('reduced', 'private')),
  app_url         text NOT NULL,                -- para el enlace al turno
  refresh_token   bytea,                        -- cifrado por la API; la clave no está en la base
  exports_from    timestamptz NOT NULL DEFAULT now(),  -- los turnos ya terminados no se copian
  last_sync_at    timestamptz,
  last_error      text,                         -- código, nunca el texto de Google
  lease_until     timestamptz,                  -- una sola sincronización a la vez
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, professional_id),
  FOREIGN KEY (organization_id, professional_id) REFERENCES professionals,
  CHECK (status <> 'connected' OR refresh_token IS NOT NULL)
);

-- Qué versión de cada turno está en Google. El evento usa el identificador del turno: repetir un envío no duplica.
CREATE TABLE google_event_links (
  organization_id     uuid NOT NULL,
  connection_id       uuid NOT NULL,
  appointment_id      uuid NOT NULL,
  in_google           boolean NOT NULL,         -- se anota antes de enviar: ante la duda, puede estar
  appointment_version integer NOT NULL DEFAULT 0,
  patient_version     integer,
  profile             text,
  attempts            integer NOT NULL DEFAULT 0,
  next_attempt_at     timestamptz,
  PRIMARY KEY (organization_id, connection_id, appointment_id),
  FOREIGN KEY (organization_id, connection_id)  REFERENCES google_connections,
  FOREIGN KEY (organization_id, appointment_id) REFERENCES appointments
);
CREATE INDEX google_event_links_appointment_idx ON google_event_links (organization_id, appointment_id);

-- Turnos que están o deberían estar en Google. Se calcula comparando versiones, así nada queda afuera si algo se corta.
CREATE VIEW google_sync WITH (security_invoker = true) AS
SELECT a.organization_id, g.id AS connection_id, a.id AS appointment_id, a.starts_at, w.wanted,
  (l.appointment_id IS NULL OR l.appointment_version <> a.version
    OR l.patient_version IS DISTINCT FROM p.version OR l.profile IS DISTINCT FROM g.profile) AS pending,
  coalesce(l.attempts, 0) AS attempts, l.next_attempt_at
FROM google_connections g
JOIN appointments a ON a.organization_id = g.organization_id AND a.kind = 'appointment'
CROSS JOIN LATERAL (SELECT a.professional_id = g.professional_id AND a.attention <> 'cancelled' AS wanted) w
LEFT JOIN google_event_links l
  ON l.organization_id = a.organization_id AND l.connection_id = g.id AND l.appointment_id = a.id
LEFT JOIN patients p ON p.organization_id = a.organization_id AND p.id = a.patient_id
WHERE g.status <> 'disconnected' AND (coalesce(l.in_google, false) OR (w.wanted AND a.ends_at >= g.exports_from));

-- Toma las conexiones con algo para enviar. Si la sincronización se cae, la reserva vence sola.
CREATE FUNCTION claim_google_sync(p_organization uuid DEFAULT NULL)
  RETURNS TABLE (organization_id uuid, connection_id uuid)
  LANGUAGE sql SECURITY DEFINER SET search_path = app, pg_temp AS $$
  UPDATE google_connections g SET lease_until = now() + interval '2 minutes'
  WHERE (g.organization_id, g.id) IN (
    SELECT c.organization_id, c.id FROM google_connections c
    JOIN organizations o ON o.id = c.organization_id AND o.status = 'active'
    WHERE c.status = 'connected' AND (c.lease_until IS NULL OR c.lease_until < now())
      AND (p_organization IS NULL OR c.organization_id = p_organization)
      AND EXISTS (SELECT 1 FROM google_sync s
                  WHERE s.organization_id = c.organization_id AND s.connection_id = c.id AND s.pending
                    AND (s.next_attempt_at IS NULL OR s.next_attempt_at <= now()))
    FOR UPDATE OF c SKIP LOCKED)
  RETURNING g.organization_id, g.id
$$;
GRANT EXECUTE ON FUNCTION claim_google_sync(uuid) TO app_worker;

ALTER TABLE google_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE google_event_links ENABLE ROW LEVEL SECURITY;

-- El equipo ve el estado de cada turno. La conexión la maneja el titular, y la API no puede leer el permiso guardado.
CREATE POLICY org_read ON google_connections FOR SELECT TO app_api USING (organization_id = (SELECT active_org_id()));
CREATE POLICY owner_insert ON google_connections FOR INSERT TO app_api
  WITH CHECK (organization_id = (SELECT active_org_id()) AND (SELECT has_role('OWNER')) AND connected_by = (SELECT current_user_id()));
CREATE POLICY owner_update ON google_connections FOR UPDATE TO app_api
  USING (organization_id = (SELECT active_org_id()) AND (SELECT has_role('OWNER')))
  WITH CHECK (organization_id = (SELECT active_org_id()) AND (SELECT has_role('OWNER')));
GRANT SELECT (id, organization_id, professional_id, connected_by, status, google_subject, google_email, calendar_id,
  calendar_name, profile, app_url, exports_from, last_sync_at, last_error, lease_until) ON google_connections TO app_api;
GRANT INSERT, UPDATE ON google_connections TO app_api;

CREATE POLICY org_read ON google_event_links FOR SELECT TO app_api USING (organization_id = (SELECT active_org_id()));
-- Con otro calendario se empieza de cero.
CREATE POLICY owner_reset ON google_event_links FOR DELETE TO app_api
  USING (organization_id = (SELECT active_org_id()) AND (SELECT has_role('OWNER')));
GRANT SELECT, DELETE ON google_event_links TO app_api;
GRANT SELECT ON google_sync TO app_api, app_worker;

CREATE POLICY worker_org ON google_connections TO app_worker
  USING (organization_id = requested_org_id()) WITH CHECK (organization_id = requested_org_id());
GRANT SELECT, UPDATE (status, refresh_token, last_sync_at, last_error, lease_until) ON google_connections TO app_worker;
CREATE POLICY worker_org ON google_event_links TO app_worker
  USING (organization_id = requested_org_id()) WITH CHECK (organization_id = requested_org_id());
GRANT SELECT, INSERT, UPDATE ON google_event_links TO app_worker;
-- Para armar el enlace al turno.
CREATE POLICY worker_org ON organizations FOR SELECT TO app_worker USING (id = requested_org_id());
GRANT SELECT ON organizations TO app_worker;

RESET ROLE;
