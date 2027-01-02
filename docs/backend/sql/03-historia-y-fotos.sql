-- Diseño de referencia: historia, planes, seguimientos y fotos (segunda entrega).
-- Esquema aparte: el trabajador y la plataforma no tienen ningún permiso acá.
GRANT CREATE ON DATABASE :"DBNAME" TO app_owner;
SET ROLE app_owner;
CREATE SCHEMA clinical;
GRANT USAGE ON SCHEMA clinical TO app_api;
SET search_path = clinical, app, extensions;

-- Autorización explícita sobre una paciente: consulta sin turno previo o acceso entre colegas.
CREATE TABLE access_grants (
  id              uuid NOT NULL DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  patient_id      uuid NOT NULL,
  professional_id uuid NOT NULL,
  basis           text NOT NULL CHECK (basis IN ('direct_care', 'shared_by_colleague')),
  reason          text NOT NULL CHECK (trim(reason) <> ''),
  granted_by      uuid NOT NULL REFERENCES app.users,
  granted_at      timestamptz NOT NULL DEFAULT now(),
  expires_at      timestamptz,
  revoked_at      timestamptz,
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, patient_id)      REFERENCES app.patients,
  FOREIGN KEY (organization_id, professional_id) REFERENCES app.professionals
);

CREATE FUNCTION my_professional_id() RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT p.id FROM professionals p
  WHERE p.organization_id = active_org_id() AND p.membership_id = active_membership_id() AND p.active
$$;
GRANT EXECUTE ON FUNCTION my_professional_id() TO app_api;

CREATE TABLE encounters (
  id              uuid NOT NULL DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  patient_id      uuid NOT NULL,
  professional_id uuid NOT NULL,
  appointment_id  uuid,                          -- admite consulta sin turno
  occurred_at     timestamptz NOT NULL,
  is_summary      boolean NOT NULL DEFAULT false, -- resumen de la etapa anterior al sistema
  summary_source  text,
  outcome         text CHECK (outcome IN ('scheduled', 'follow_up', 'on_demand')),
  outcome_note    text,
  previous_attention app.attention_status,       -- para devolver el turno si se descarta
  draft_version   integer NOT NULL DEFAULT 1,    -- evita pisar el borrador desde otra ventana
  closed_at       timestamptz,
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, id, patient_id),
  FOREIGN KEY (organization_id, patient_id)      REFERENCES app.patients,
  FOREIGN KEY (organization_id, professional_id) REFERENCES app.professionals,
  FOREIGN KEY (organization_id, appointment_id)  REFERENCES app.appointments,
  CHECK (NOT is_summary OR summary_source IS NOT NULL),
  CHECK (closed_at IS NULL OR is_summary OR outcome IS NOT NULL)
);
-- Empezar dos veces retoma la misma consulta.
CREATE UNIQUE INDEX one_open_encounter ON encounters (organization_id, patient_id, professional_id)
  WHERE closed_at IS NULL AND NOT is_summary;

-- Rol médico + relación asistencial. Si se corrige un turno mal vinculado, el acceso
-- que daba ese turno desaparece solo.
CREATE FUNCTION can_access_patient(p_patient uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = clinical, app, pg_temp AS $$
  SELECT has_role('DOCTOR') AND (
    EXISTS (SELECT 1 FROM appointments a
            WHERE a.organization_id = active_org_id() AND a.patient_id = p_patient
              AND a.professional_id = my_professional_id() AND a.attention <> 'cancelled')
    OR EXISTS (SELECT 1 FROM encounters e
            WHERE e.organization_id = active_org_id() AND e.patient_id = p_patient
              AND e.professional_id = my_professional_id())
    OR EXISTS (SELECT 1 FROM access_grants g
            WHERE g.organization_id = active_org_id() AND g.patient_id = p_patient
              AND g.professional_id = my_professional_id() AND g.revoked_at IS NULL
              AND (g.expires_at IS NULL OR g.expires_at > now())))
$$;
GRANT EXECUTE ON FUNCTION can_access_patient(uuid) TO app_api;

-- Versión 1 = borrador editable. Al cerrar se congela; cada corrección es una versión nueva
-- con motivo. Procedimientos, zonas, productos y dosis van en content con esquema validado.
CREATE TABLE encounter_versions (
  organization_id  uuid NOT NULL,
  encounter_id     uuid NOT NULL,
  patient_id       uuid NOT NULL,
  version          integer NOT NULL CHECK (version > 0),
  content          jsonb NOT NULL,
  author_id        uuid NOT NULL REFERENCES app.users,
  amendment_reason text,
  saved_at         timestamptz NOT NULL DEFAULT now(),
  locked_at        timestamptz,
  PRIMARY KEY (organization_id, encounter_id, version),
  FOREIGN KEY (organization_id, encounter_id, patient_id)
    REFERENCES encounters (organization_id, id, patient_id),
  CHECK (version = 1 OR trim(amendment_reason) <> '' AND amendment_reason IS NOT NULL),
  CHECK (version = 1 OR locked_at IS NOT NULL)
);
CREATE FUNCTION protect_locked() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(OLD) ->> TG_ARGV[0]) IS NOT NULL THEN
    RAISE EXCEPTION 'closed_record_is_immutable' USING ERRCODE = '23514';
  END IF;
  RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
END $$;
-- Un borrador se puede descartar; una atención cerrada no se edita ni se borra.
CREATE TRIGGER encounter_versions_locked BEFORE UPDATE OR DELETE ON encounter_versions
  FOR EACH ROW EXECUTE FUNCTION protect_locked('locked_at');
CREATE TRIGGER encounters_closed BEFORE UPDATE OR DELETE ON encounters
  FOR EACH ROW EXECUTE FUNCTION protect_locked('closed_at');

-- Cada revisión del plan es una fila nueva; lo propuesto no cuenta como realizado.
CREATE TABLE plan_revisions (
  organization_id uuid NOT NULL,
  plan_id         uuid NOT NULL,
  patient_id      uuid NOT NULL,
  revision        integer NOT NULL CHECK (revision > 0),
  steps           jsonb NOT NULL,                -- opción conversada | acordado | realizado
  author_id       uuid NOT NULL REFERENCES app.users,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, plan_id, revision),
  FOREIGN KEY (organization_id, patient_id) REFERENCES app.patients
);

-- Plantillas por procedimiento: proponen zonas y productos, nunca cantidades.
CREATE TABLE procedure_templates (
  id              uuid NOT NULL DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES app.organizations,
  service_id      uuid,
  name            text NOT NULL,
  content         jsonb NOT NULL,
  version         integer NOT NULL DEFAULT 1,
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, service_id) REFERENCES app.services
);

-- Alertas en texto libre. Retirar conserva quién y cuándo.
CREATE TABLE clinical_alerts (
  id              uuid NOT NULL DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  patient_id      uuid NOT NULL,
  detail          text NOT NULL,
  recorded_by     uuid NOT NULL REFERENCES app.users,
  recorded_at     timestamptz NOT NULL DEFAULT now(),
  retired_at      timestamptz,
  retired_by      uuid REFERENCES app.users,
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, patient_id) REFERENCES app.patients
);

-- La tarea administrativa queda en app; el motivo clínico, aparte.
CREATE TABLE app.follow_ups (
  id              uuid NOT NULL DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  patient_id      uuid NOT NULL,
  encounter_id    uuid NOT NULL,                 -- visita en la que se acordó
  responsible_membership_id uuid NOT NULL,
  kind            text NOT NULL CHECK (kind IN ('control', 'session', 'reassessment', 'next_visit')),
  review_on       date NOT NULL,
  status          text NOT NULL DEFAULT 'open'
                    CHECK (status IN ('open', 'scheduled', 'resolved')),
  appointment_id  uuid,
  version         integer NOT NULL DEFAULT 1,
  resolved_at     timestamptz,
  resolved_by     uuid REFERENCES app.users,
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, id, patient_id),
  FOREIGN KEY (organization_id, encounter_id, patient_id)
    REFERENCES encounters (organization_id, id, patient_id),
  FOREIGN KEY (organization_id, appointment_id) REFERENCES app.appointments,
  FOREIGN KEY (organization_id, responsible_membership_id) REFERENCES app.memberships,
  CHECK (status <> 'scheduled' OR appointment_id IS NOT NULL)
);
CREATE TABLE follow_up_reasons (
  organization_id uuid NOT NULL,
  follow_up_id    uuid NOT NULL,
  patient_id      uuid NOT NULL,
  reason          text NOT NULL,
  PRIMARY KEY (organization_id, follow_up_id),
  FOREIGN KEY (organization_id, follow_up_id, patient_id)
    REFERENCES app.follow_ups (organization_id, id, patient_id)
);

CREATE TABLE photos (
  id              uuid NOT NULL DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  patient_id      uuid NOT NULL,
  encounter_id    uuid NOT NULL,
  zone            text NOT NULL,
  view            text NOT NULL,
  taken_at        timestamptz NOT NULL,
  object_key      text NOT NULL UNIQUE,          -- <organización>/<paciente>/<foto>/original
  sha256          bytea NOT NULL,                -- prueba de que el original no cambió
  uploaded_by     uuid NOT NULL REFERENCES app.users,
  status          text NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading', 'ready')),
  -- Guardada por error: queda la constancia, la imagen deja de entregarse.
  voided_at       timestamptz,
  voided_by       uuid REFERENCES app.users,
  void_reason     text,
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, id, patient_id),
  FOREIGN KEY (organization_id, encounter_id, patient_id)
    REFERENCES encounters (organization_id, id, patient_id),
  CHECK (voided_at IS NULL OR (voided_by IS NOT NULL AND trim(void_reason) <> '')),
  CHECK (object_key LIKE organization_id::text || '/' || patient_id::text || '/%')
);

-- Vinculación temporal entre la visita abierta en la computadora y el celular.
CREATE TABLE capture_links (
  id              uuid NOT NULL DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  patient_id      uuid NOT NULL,
  encounter_id    uuid NOT NULL,
  professional_id uuid NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  expires_at      timestamptz NOT NULL,
  confirmed_at    timestamptz,
  replaced_by     uuid,
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, encounter_id, patient_id)
    REFERENCES encounters (organization_id, id, patient_id),
  FOREIGN KEY (organization_id, professional_id) REFERENCES app.professionals,
  FOREIGN KEY (organization_id, replaced_by) REFERENCES capture_links
);

-- Decisión por finalidad. Cada cambio agrega una fila: vale la última que alcanza a la foto.
-- Sin filas = «sin registrar», que no autoriza.
CREATE TYPE image_use AS ENUM ('clinical_documentation', 'show_to_patients', 'social_media', 'teaching');
CREATE TABLE image_use_decisions (
  id              uuid NOT NULL DEFAULT gen_random_uuid(),
  sequence        bigint GENERATED ALWAYS AS IDENTITY,
  organization_id uuid NOT NULL,
  patient_id      uuid NOT NULL,
  use             image_use NOT NULL,
  decision        text NOT NULL CHECK (decision IN ('granted', 'rejected', 'revoked')),
  scope           text NOT NULL CHECK (scope IN ('all', 'encounter', 'photos')),
  encounter_id    uuid,
  evidence        text NOT NULL,                 -- respaldo: documento firmado, etc.
  expires_on      date,                          -- último día en que vale
  recorded_by     uuid NOT NULL REFERENCES app.users,
  recorded_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, id, patient_id),
  FOREIGN KEY (organization_id, patient_id) REFERENCES app.patients,
  FOREIGN KEY (organization_id, encounter_id, patient_id)
    REFERENCES encounters (organization_id, id, patient_id),
  CHECK ((scope = 'encounter') = (encounter_id IS NOT NULL)),
  CHECK (expires_on IS NULL OR decision = 'granted'),
  -- Documentar solo registra su fundamento: no habilita ninguna salida.
  CHECK (use <> 'clinical_documentation' OR (decision = 'granted' AND scope = 'all'))
);
CREATE TABLE image_use_decision_photos (         -- solo con scope = 'photos'
  organization_id uuid NOT NULL,
  decision_id     uuid NOT NULL,
  patient_id      uuid NOT NULL,
  photo_id        uuid NOT NULL,
  PRIMARY KEY (organization_id, decision_id, photo_id),
  FOREIGN KEY (organization_id, decision_id, patient_id)
    REFERENCES image_use_decisions (organization_id, id, patient_id),
  FOREIGN KEY (organization_id, photo_id, patient_id)
    REFERENCES photos (organization_id, id, patient_id)
);
-- Un rechazo o una revocación general también anula los permisos puntuales previos.
CREATE FUNCTION photo_use_allowed(p_photo uuid, p_use image_use) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = clinical, app, pg_temp AS $$
  SELECT coalesce((
    SELECT d.decision = 'granted' AND d.use <> 'clinical_documentation'
       AND (d.expires_on IS NULL OR d.expires_on >= (now() AT TIME ZONE o.time_zone)::date)
    FROM photos p
    JOIN organizations o ON o.id = p.organization_id
    JOIN image_use_decisions d
      ON d.organization_id = p.organization_id AND d.patient_id = p.patient_id AND d.use = p_use
     AND (d.scope = 'all' OR d.encounter_id = p.encounter_id
          OR EXISTS (SELECT 1 FROM image_use_decision_photos x
                     WHERE x.organization_id = d.organization_id AND x.decision_id = d.id
                       AND x.photo_id = p.id))
    WHERE p.id = p_photo AND p.organization_id = active_org_id() AND p.voided_at IS NULL
    ORDER BY d.sequence DESC LIMIT 1), false)
$$;
GRANT EXECUTE ON FUNCTION photo_use_allowed(uuid, image_use) TO app_api;

-- Constancia de cada copia que salió de la historia.
CREATE TABLE photo_copies (
  id              uuid NOT NULL DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  patient_id      uuid NOT NULL,
  photo_id        uuid NOT NULL,
  use             image_use NOT NULL,
  decision_id     uuid NOT NULL,
  created_by      uuid NOT NULL REFERENCES app.users,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, photo_id, patient_id) REFERENCES photos (organization_id, id, patient_id),
  FOREIGN KEY (organization_id, decision_id, patient_id)
    REFERENCES image_use_decisions (organization_id, id, patient_id)
);

ALTER TABLE access_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.follow_ups ENABLE ROW LEVEL SECURITY;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['encounters', 'encounter_versions', 'plan_revisions',
                           'clinical_alerts', 'follow_up_reasons', 'photos', 'capture_links',
                           'image_use_decisions', 'image_use_decision_photos', 'photo_copies'] LOOP
    EXECUTE format('ALTER TABLE clinical.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY treating_doctor ON clinical.%I TO app_api
      USING (organization_id = (SELECT app.active_org_id()) AND clinical.can_access_patient(patient_id))
      WITH CHECK (organization_id = (SELECT app.active_org_id()) AND clinical.can_access_patient(patient_id))$p$, t);
    EXECUTE format('GRANT SELECT, INSERT ON clinical.%I TO app_api', t);
  END LOOP;
END $$;
GRANT UPDATE ON encounters, encounter_versions, follow_up_reasons TO app_api;
GRANT DELETE ON encounters, encounter_versions TO app_api;   -- solo borradores: lo cuida el disparador
GRANT UPDATE (status, voided_at, voided_by, void_reason) ON photos TO app_api;
GRANT UPDATE (retired_at, retired_by) ON clinical_alerts TO app_api;
GRANT UPDATE (confirmed_at, expires_at, replaced_by) ON capture_links TO app_api;
-- Se suma a la política general: sin autorización vigente no hay copia.
CREATE POLICY use_must_be_allowed ON photo_copies AS RESTRICTIVE FOR INSERT TO app_api
  WITH CHECK (photo_use_allowed(photo_id, use));

ALTER TABLE procedure_templates ENABLE ROW LEVEL SECURITY;
CREATE POLICY doctors ON procedure_templates TO app_api
  USING (organization_id = (SELECT active_org_id()) AND (SELECT has_role('DOCTOR')))
  WITH CHECK (organization_id = (SELECT active_org_id()) AND (SELECT has_role('DOCTOR')));
GRANT SELECT, INSERT, UPDATE, DELETE ON procedure_templates TO app_api;

CREATE POLICY doctor_reads ON access_grants FOR SELECT TO app_api USING (
  organization_id = (SELECT active_org_id()) AND (SELECT has_role('DOCTOR')));
CREATE POLICY doctor_grants ON access_grants FOR INSERT TO app_api WITH CHECK (
  organization_id = (SELECT active_org_id()) AND (SELECT has_role('DOCTOR'))
  AND granted_by = (SELECT current_user_id())
  AND CASE basis WHEN 'direct_care' THEN professional_id = (SELECT my_professional_id())
                 ELSE can_access_patient(patient_id) END);
CREATE POLICY doctor_revokes ON access_grants FOR UPDATE TO app_api USING (
  organization_id = (SELECT active_org_id()) AND can_access_patient(patient_id));
GRANT SELECT, INSERT, UPDATE (revoked_at) ON access_grants TO app_api;

CREATE POLICY org_member ON app.follow_ups TO app_api
  USING (organization_id = (SELECT active_org_id()))
  WITH CHECK (organization_id = (SELECT active_org_id()));
GRANT SELECT, INSERT, UPDATE ON app.follow_ups TO app_api;

RESET ROLE;
