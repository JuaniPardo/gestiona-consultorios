-- Foto de perfil: una miniatura opcional para reconocer a la paciente en el buscador.
-- Es un dato administrativo, como el teléfono. Las fotos clínicas viven aparte, en clinical.photos.
SET ROLE app_owner;
SET search_path = app, extensions;

-- En su propia tabla: buscar pacientes no lee las imágenes y cambiarla no altera la versión de la ficha.
CREATE TABLE patient_avatars (
  organization_id uuid NOT NULL,
  patient_id      uuid NOT NULL,
  -- Nuevo con cada foto: sirve para saber si la copia que ya se bajó sigue vigente.
  id              uuid NOT NULL DEFAULT gen_random_uuid(),
  image           bytea NOT NULL CHECK (octet_length(image) <= 65536),   -- WebP de 160 × 160
  updated_by      uuid REFERENCES users,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, patient_id),
  UNIQUE (organization_id, id),
  FOREIGN KEY (organization_id, patient_id) REFERENCES patients
);

ALTER TABLE patient_avatars ENABLE ROW LEVEL SECURITY;
-- La ve cualquier integrante activo; la cambian titulares y médicos. Recepción no, aunque la API se equivoque.
CREATE POLICY org_read ON patient_avatars FOR SELECT TO app_api
  USING (organization_id = (SELECT active_org_id()));
CREATE POLICY owner_or_doctor_write ON patient_avatars TO app_api
  USING (organization_id = (SELECT active_org_id()) AND ((SELECT has_role('OWNER')) OR (SELECT has_role('DOCTOR'))))
  WITH CHECK (organization_id = (SELECT active_org_id()) AND ((SELECT has_role('OWNER')) OR (SELECT has_role('DOCTOR'))));
GRANT SELECT, INSERT, UPDATE, DELETE ON patient_avatars TO app_api;

RESET ROLE;
