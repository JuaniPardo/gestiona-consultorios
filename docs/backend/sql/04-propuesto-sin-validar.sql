-- PROPUESTO. Sin validar con la médica titular: no implementar hasta que lo confirme.
-- Consentimiento informado, alergias y contraindicaciones, lote y complicaciones.
SET ROLE app_owner;
SET search_path = clinical, app, extensions;

-- Distinto de image_use_decisions: esto autoriza un procedimiento, no el uso de fotos.
CREATE TABLE informed_consents (
  id               uuid NOT NULL DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL,
  patient_id       uuid NOT NULL,
  encounter_id     uuid,
  procedure_name   text NOT NULL,
  template_version text NOT NULL,                -- qué texto exacto se firmó
  status           text NOT NULL CHECK (status IN ('signed', 'declined', 'revoked')),
  document_key     text,
  recorded_by      uuid NOT NULL REFERENCES app.users,
  recorded_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, patient_id) REFERENCES app.patients,
  FOREIGN KEY (organization_id, encounter_id, patient_id)
    REFERENCES encounters (organization_id, id, patient_id),
  CHECK (status <> 'signed' OR document_key IS NOT NULL)
);

CREATE TABLE patient_alerts (
  id              uuid NOT NULL DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  patient_id      uuid NOT NULL,
  kind            text NOT NULL CHECK (kind IN ('allergy', 'contraindication', 'none_known')),
  detail          text,
  severity        text CHECK (severity IN ('low', 'moderate', 'high')),
  recorded_by     uuid NOT NULL REFERENCES app.users,
  recorded_at     timestamptz NOT NULL DEFAULT now(),
  resolved_at     timestamptz,
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, patient_id) REFERENCES app.patients,
  -- «Preguntado y negativo» no es lo mismo que «sin preguntar».
  CHECK (kind = 'none_known' OR detail IS NOT NULL)
);

CREATE TABLE product_applications (
  id              uuid NOT NULL DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  patient_id      uuid NOT NULL,
  encounter_id    uuid NOT NULL,
  product_name    text NOT NULL,
  is_injectable   boolean NOT NULL,
  lot_number      text,
  expires_on      date,
  zone            text NOT NULL,
  amount          numeric(10, 3) NOT NULL CHECK (amount > 0),
  unit            text NOT NULL,
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, encounter_id, patient_id)
    REFERENCES encounters (organization_id, id, patient_id),
  CONSTRAINT injectable_needs_lot CHECK (NOT is_injectable OR trim(lot_number) <> '' AND lot_number IS NOT NULL)
);
CREATE INDEX product_lot_idx ON product_applications (organization_id, product_name, lot_number);

CREATE TABLE complications (
  id              uuid NOT NULL DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  patient_id      uuid NOT NULL,
  encounter_id    uuid NOT NULL,                 -- atención que la originó
  detected_at     timestamptz NOT NULL,
  description     text NOT NULL,
  management      text,
  resolved_at     timestamptz,
  recorded_by     uuid NOT NULL REFERENCES app.users,
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, encounter_id, patient_id)
    REFERENCES encounters (organization_id, id, patient_id)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['informed_consents', 'patient_alerts', 'product_applications',
                           'complications'] LOOP
    EXECUTE format('ALTER TABLE clinical.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY treating_doctor ON clinical.%I TO app_api
      USING (organization_id = (SELECT app.active_org_id()) AND clinical.can_access_patient(patient_id))
      WITH CHECK (organization_id = (SELECT app.active_org_id()) AND clinical.can_access_patient(patient_id))$p$, t);
    EXECUTE format('GRANT SELECT, INSERT ON clinical.%I TO app_api', t);
  END LOOP;
END $$;
GRANT UPDATE (resolved_at) ON patient_alerts TO app_api;
GRANT UPDATE (management, resolved_at) ON complications TO app_api;
RESET ROLE;
