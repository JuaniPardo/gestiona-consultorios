-- Google Calendar, segunda parte: lo que se escribe en el calendario de la app llega a «Completar turnos».
-- Solo se lee ese calendario: el permiso sigue siendo el mismo y no alcanza a los demás.
SET ROLE app_owner;
SET search_path = app, extensions;

ALTER TABLE google_connections
  ADD COLUMN sync_token text,           -- desde dónde seguir leyendo
  ADD COLUMN listed_at  timestamptz,    -- última lectura completa: se repite cada día
  ADD COLUMN checked_at timestamptz;    -- último intento, para no consultar a Google de más

-- Ahora el vínculo también puede nacer en Google. `base_*` es el último horario en que los dos lados coincidieron.
ALTER TABLE google_event_links
  ADD COLUMN event_id         text,
  ADD COLUMN etag             text,
  ADD COLUMN summary          text,
  ADD COLUMN base_starts_at   timestamptz,
  ADD COLUMN base_ends_at     timestamptz,
  -- Hay que decidir: cambió de horario en los dos lados, o se borró en Google algo que no conviene cancelar solo.
  ADD COLUMN review           text CHECK (review IN ('moved', 'deleted')),
  ADD COLUMN review_starts_at timestamptz,
  ADD COLUMN review_ends_at   timestamptz,
  ADD COLUMN removed          boolean NOT NULL DEFAULT false,  -- se canceló porque lo borraron en Google
  ADD COLUMN classified       boolean NOT NULL DEFAULT false,  -- alguien ya dijo que es un bloqueo, o se repite
  ADD CHECK ((review IS NOT DISTINCT FROM 'moved') = (review_starts_at IS NOT NULL AND review_ends_at IS NOT NULL));
UPDATE google_event_links l SET event_id = replace(l.appointment_id::text, '-', '');
UPDATE google_event_links l SET base_starts_at = a.starts_at, base_ends_at = a.ends_at
FROM appointments a
WHERE a.organization_id = l.organization_id AND a.id = l.appointment_id AND a.version = l.appointment_version AND l.in_google;
ALTER TABLE google_event_links ALTER COLUMN event_id SET NOT NULL;
CREATE UNIQUE INDEX google_event_links_event_uq ON google_event_links (organization_id, connection_id, event_id);

-- Lo que espera una decisión no se envía, salvo que el turno se haya cancelado acá.
CREATE OR REPLACE VIEW google_sync WITH (security_invoker = true) AS
SELECT a.organization_id, g.id AS connection_id, a.id AS appointment_id, a.starts_at, w.wanted,
  (l.review IS NULL OR NOT w.wanted) AND
  (l.appointment_id IS NULL OR l.appointment_version <> a.version
    OR l.patient_version IS DISTINCT FROM p.version OR l.profile IS DISTINCT FROM g.profile) AS pending,
  coalesce(l.attempts, 0) AS attempts, l.next_attempt_at,
  CASE WHEN w.wanted THEN l.review END AS review
FROM google_connections g
JOIN appointments a ON a.organization_id = g.organization_id AND a.kind = 'appointment'
CROSS JOIN LATERAL (SELECT a.professional_id = g.professional_id AND a.attention <> 'cancelled' AS wanted) w
LEFT JOIN google_event_links l
  ON l.organization_id = a.organization_id AND l.connection_id = g.id AND l.appointment_id = a.id
LEFT JOIN patients p ON p.organization_id = a.organization_id AND p.id = a.patient_id
WHERE g.status <> 'disconnected' AND (coalesce(l.in_google, false) OR (w.wanted AND a.ends_at >= g.exports_from));

-- Toma las conexiones con algo para enviar y las que hace rato no se leen.
CREATE OR REPLACE FUNCTION claim_google_sync(p_organization uuid DEFAULT NULL)
  RETURNS TABLE (organization_id uuid, connection_id uuid)
  LANGUAGE sql SECURITY DEFINER SET search_path = app, pg_temp AS $$
  UPDATE google_connections g SET lease_until = now() + interval '2 minutes', checked_at = now()
  WHERE (g.organization_id, g.id) IN (
    SELECT c.organization_id, c.id FROM google_connections c
    JOIN organizations o ON o.id = c.organization_id AND o.status = 'active'
    WHERE c.status = 'connected' AND (c.lease_until IS NULL OR c.lease_until < now())
      AND (p_organization IS NULL OR c.organization_id = p_organization)
      AND (c.checked_at IS NULL OR c.checked_at < now() - interval '15 seconds'
        OR EXISTS (SELECT 1 FROM google_sync s
                   WHERE s.organization_id = c.organization_id AND s.connection_id = c.id AND s.pending
                     AND (s.next_attempt_at IS NULL OR s.next_attempt_at <= now())))
    FOR UPDATE OF c SKIP LOCKED)
  RETURNING g.organization_id, g.id
$$;

-- Lo anotado sigue sin poder cambiarse desde la app. Si nació en Google y nadie eligió paciente todavía, corregirlo
-- allá sí lo actualiza: «María» pasa a «María Botox» antes de completarlo.
CREATE OR REPLACE FUNCTION guard_appointment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Una persona no puede usar la marca de revisión para forzar una doble reserva.
  IF NEW.overlap_review AND current_user <> 'app_worker'
     AND (TG_OP = 'INSERT' OR NOT OLD.overlap_review) THEN
    RAISE EXCEPTION 'overlap_review_is_import_only' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.original_text IS DISTINCT FROM OLD.original_text AND OLD.original_text IS NOT NULL
       AND NOT (current_user = 'app_worker' AND OLD.origin = 'google' AND OLD.patient_id IS NULL) THEN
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

GRANT UPDATE (sync_token, listed_at, checked_at) ON google_connections TO app_worker;
-- Resolver una diferencia y clasificar un evento los hace el equipo.
CREATE POLICY org_resolve ON google_event_links FOR UPDATE TO app_api
  USING (organization_id = (SELECT active_org_id())) WITH CHECK (organization_id = (SELECT active_org_id()));
GRANT UPDATE (appointment_version, base_starts_at, base_ends_at, review, review_starts_at, review_ends_at, classified)
  ON google_event_links TO app_api;

RESET ROLE;
