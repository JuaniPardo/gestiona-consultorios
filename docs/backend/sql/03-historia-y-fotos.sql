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
-- Rol médico + relación asistencial. Si se corrige un turno mal vinculado, el acceso
-- que daba ese turno desaparece solo.
CREATE FUNCTION can_access_patient(p_patient uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = clinical, app, pg_temp AS $$
  SELECT has_role('DOCTOR') AND (
    EXISTS (SELECT 1 FROM appointments a
            WHERE a.organization_id = active_org_id() AND a.patient_id = p_patient
              AND a.professional_id = my_professional_id() AND a.attendance <> 'cancelled')
    OR EXISTS (SELECT 1 FROM access_grants g
            WHERE g.organization_id = active_org_id() AND g.patient_id = p_patient
              AND g.professional_id = my_professional_id() AND g.revoked_at IS NULL
              AND (g.expires_at IS NULL OR g.expires_at > now())))
$$;
GRANT EXECUTE ON FUNCTION my_professional_id(), can_access_patient(uuid) TO app_api;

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
  closed_at       timestamptz,
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, id, patient_id),
  FOREIGN KEY (organization_id, patient_id)      REFERENCES app.patients,
  FOREIGN KEY (organization_id, professional_id) REFERENCES app.professionals,
  FOREIGN KEY (organization_id, appointment_id)  REFERENCES app.appointments,
  CHECK (NOT is_summary OR summary_source IS NOT NULL),
  CHECK (closed_at IS NULL OR is_summary OR outcome IS NOT NULL)
);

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
  IF OLD.locked_at IS NOT NULL THEN
    RAISE EXCEPTION 'closed_record_is_immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER encounter_versions_locked BEFORE UPDATE ON encounter_versions
  FOR EACH ROW EXECUTE FUNCTION protect_locked();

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

-- Recepción ve la tarea administrativa (app.follow_ups); el motivo clínico queda aparte.
CREATE TABLE app.follow_ups (
  id              uuid NOT NULL DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  patient_id      uuid NOT NULL,
  responsible_membership_id uuid NOT NULL,
  review_on       date NOT NULL,
  admin_label     text NOT NULL,                 -- «Coordinar control»
  status          text NOT NULL DEFAULT 'open'
                    CHECK (status IN ('open', 'scheduled', 'resolved')),
  appointment_id  uuid,
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, id, patient_id),
  FOREIGN KEY (organization_id, patient_id)     REFERENCES app.patients,
  FOREIGN KEY (organization_id, appointment_id) REFERENCES app.appointments,
  FOREIGN KEY (organization_id, responsible_membership_id) REFERENCES app.memberships
);
CREATE TABLE follow_up_reasons (
  organization_id uuid NOT NULL,
  follow_up_id    uuid NOT NULL,
  patient_id      uuid NOT NULL,
  encounter_id    uuid,
  reason          text NOT NULL,
  PRIMARY KEY (organization_id, follow_up_id),
  FOREIGN KEY (organization_id, follow_up_id, patient_id)
    REFERENCES app.follow_ups (organization_id, id, patient_id),
  FOREIGN KEY (organization_id, encounter_id, patient_id)
    REFERENCES encounters (organization_id, id, patient_id)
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
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, id, patient_id),
  FOREIGN KEY (organization_id, encounter_id, patient_id)
    REFERENCES encounters (organization_id, id, patient_id),
  CHECK (object_key LIKE organization_id::text || '/' || patient_id::text || '/%')
);

-- Decisión por finalidad externa. Cada cambio agrega una fila: vale la última.
-- Sin filas = «sin registrar», que no autoriza.
CREATE TYPE image_use AS ENUM ('show_to_patients', 'social_media', 'teaching');
CREATE TABLE image_use_decisions (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id uuid NOT NULL,
  patient_id      uuid NOT NULL,
  use             image_use NOT NULL,
  decision        text NOT NULL CHECK (decision IN ('granted', 'rejected', 'revoked')),
  encounter_id    uuid,                          -- NULL = todas las fotos de la paciente
  evidence        text NOT NULL,                 -- respaldo: documento firmado, etc.
  expires_at      timestamptz,
  recorded_by     uuid NOT NULL REFERENCES app.users,
  recorded_at     timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, patient_id) REFERENCES app.patients,
  FOREIGN KEY (organization_id, encounter_id, patient_id)
    REFERENCES encounters (organization_id, id, patient_id)
);
-- Un rechazo o una revocación general también anula los permisos puntuales previos.
CREATE FUNCTION photo_use_allowed(p_photo uuid, p_use image_use) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = clinical, app, pg_temp AS $$
  SELECT coalesce((
    SELECT d.decision = 'granted' AND (d.expires_at IS NULL OR d.expires_at > now())
    FROM photos p
    JOIN image_use_decisions d
      ON d.organization_id = p.organization_id AND d.patient_id = p.patient_id AND d.use = p_use
     AND (d.encounter_id IS NULL OR d.encounter_id = p.encounter_id)
    WHERE p.id = p_photo AND p.organization_id = active_org_id()
    ORDER BY d.id DESC LIMIT 1), false)
$$;
GRANT EXECUTE ON FUNCTION photo_use_allowed(uuid, image_use) TO app_api;

ALTER TABLE access_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.follow_ups ENABLE ROW LEVEL SECURITY;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['encounters', 'encounter_versions', 'plan_revisions',
                           'follow_up_reasons', 'photos', 'image_use_decisions'] LOOP
    EXECUTE format('ALTER TABLE clinical.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY treating_doctor ON clinical.%I TO app_api
      USING (organization_id = (SELECT app.active_org_id()) AND clinical.can_access_patient(patient_id))
      WITH CHECK (organization_id = (SELECT app.active_org_id()) AND clinical.can_access_patient(patient_id))$p$, t);
    EXECUTE format('GRANT SELECT, INSERT ON clinical.%I TO app_api', t);
  END LOOP;
END $$;
GRANT UPDATE ON encounters, encounter_versions, follow_up_reasons TO app_api;
GRANT UPDATE (status) ON photos TO app_api;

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
