-- Pruebas del diseño con dos organizaciones ficticias. Corta en el primer fallo.
\set QUIET on
SET client_min_messages = notice;
CREATE SCHEMA t; GRANT USAGE ON SCHEMA t TO PUBLIC;

-- Identificadores legibles y estables: t.id('ana') siempre da el mismo uuid.
CREATE FUNCTION t.id(name text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5(name)::uuid $$;
CREATE FUNCTION t.as_user(u text, org text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('app.user_id', CASE WHEN u = '' THEN '' ELSE t.id(u)::text END, false);
  PERFORM set_config('app.organization_id', CASE WHEN org = '' THEN '' ELSE t.id(org)::text END, false);
END $$;
CREATE FUNCTION t.ok(what text, cond boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FALLA: %', what; END IF;
  RAISE NOTICE 'ok: %', what;
END $$;
-- La sentencia debe fallar con ese código y, si se indica, mencionar ese texto.
CREATE FUNCTION t.fails(what text, code text, stmt text, mentions text DEFAULT '') RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE stmt;
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE = code AND position(mentions in SQLERRM) > 0 THEN
      RAISE NOTICE 'ok: %', what; RETURN;
    END IF;
    RAISE EXCEPTION 'FALLA: % (dio % %)', what, SQLSTATE, SQLERRM;
  END;
  RAISE EXCEPTION 'FALLA: % (no dio error)', what;
END $$;
-- La sentencia no da error pero no alcanza ninguna fila.
CREATE FUNCTION t.touches_nothing(what text, stmt text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
  EXECUTE stmt; GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM t.ok(what, n = 0);
END $$;

-- ── Datos ficticios, cargados por el dueño ──
SET search_path = app;
INSERT INTO users (id, auth_subject, email, full_name)
SELECT t.id(u), u, u || '@example.test', u
FROM unnest(ARRAY['root','titular','medica2','recepcion','titular_sin_rol_medico','nueva','aurora_dra']) u;
INSERT INTO platform_role_assignments VALUES (t.id('root'), 'SUPER_ADMIN');
INSERT INTO organizations (id, slug, name) VALUES (t.id('corvera'), 'corvera', 'Corvera'), (t.id('aurora'), 'aurora', 'Aurora');
INSERT INTO memberships (id, organization_id, user_id) VALUES
  (t.id('m_titular'),   t.id('corvera'), t.id('titular')),
  (t.id('m_medica2'),   t.id('corvera'), t.id('medica2')),
  (t.id('m_recepcion'), t.id('corvera'), t.id('recepcion')),
  (t.id('m_admin'),     t.id('corvera'), t.id('titular_sin_rol_medico')),
  (t.id('m_aurora'),    t.id('aurora'),  t.id('aurora_dra'));
INSERT INTO membership_roles (organization_id, membership_id, role) VALUES
  (t.id('corvera'), t.id('m_titular'), 'OWNER'), (t.id('corvera'), t.id('m_titular'), 'DOCTOR'),
  (t.id('corvera'), t.id('m_medica2'), 'DOCTOR'), (t.id('corvera'), t.id('m_recepcion'), 'RECEPTIONIST'),
  (t.id('corvera'), t.id('m_admin'), 'OWNER'),
  (t.id('aurora'), t.id('m_aurora'), 'OWNER'), (t.id('aurora'), t.id('m_aurora'), 'DOCTOR');
INSERT INTO professionals (id, organization_id, membership_id, display_name) VALUES
  (t.id('p_titular'), t.id('corvera'), t.id('m_titular'), 'Titular'),
  (t.id('p_medica2'), t.id('corvera'), t.id('m_medica2'), 'Médica 2'),
  (t.id('p_aurora'),  t.id('aurora'),  t.id('m_aurora'),  'Dra. Aurora');
INSERT INTO services (id, organization_id, name, default_duration_min) VALUES
  (t.id('toxina'), t.id('corvera'), 'Toxina botulínica', 60);
INSERT INTO organization_modules (organization_id, module_key, platform_allowed, org_enabled) VALUES
  (t.id('corvera'), 'google_calendar', true, true), (t.id('corvera'), 'whatsapp', true, false);
INSERT INTO patients (id, organization_id, first_name, last_name, phone_e164) VALUES
  (t.id('maria_aurora'), t.id('aurora'), 'María', 'Fernández', '+59170000001');

-- ── Estructura ──
SELECT t.ok('ninguna tabla sin RLS', NOT EXISTS (
  SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname IN ('app', 'clinical') AND c.relkind = 'r' AND NOT c.relrowsecurity));
SELECT t.ok('los roles de la aplicación no saltean RLS ni son dueños', NOT EXISTS (
  SELECT 1 FROM pg_roles r WHERE r.rolname IN ('app_api', 'app_worker', 'app_platform')
  AND (r.rolbypassrls OR r.rolsuper OR EXISTS (SELECT 1 FROM pg_class c WHERE c.relowner = r.oid))));
SELECT t.ok('ni plataforma ni trabajador tienen permisos clínicos', NOT EXISTS (
  SELECT 1 FROM information_schema.role_table_grants
  WHERE table_schema = 'clinical' AND grantee IN ('app_platform', 'app_worker', 'PUBLIC')));

-- ── Aislamiento ──
SET ROLE app_api;
SELECT t.as_user('', '');
SELECT t.ok('sin contexto no se ve nada', (SELECT count(*) FROM patients) = 0);
SELECT t.as_user('titular', 'aurora');
SELECT t.ok('pedir una organización ajena no muestra nada', (SELECT count(*) FROM patients) = 0);
SELECT t.fails('ni permite escribir en ella', '42501', $$
  INSERT INTO app.patients (organization_id, first_name) VALUES (t.id('aurora'), 'Intrusa')$$);
SELECT t.as_user('titular', 'corvera');
SELECT t.ok('el selector lista solo las propias', (SELECT array_agg(slug) FROM organizations) = '{corvera}');
INSERT INTO patients (id, organization_id, first_name, last_name, phone_e164) VALUES
  (t.id('maria_f'), t.id('corvera'), 'María', 'Fernández', '+59170000001'),
  (t.id('maria_g'), t.id('corvera'), 'Maria', 'García',    '+59170000001');
SELECT t.ok('mismo teléfono en dos centros no vincula fichas', (SELECT count(*) FROM patients) = 2);
SELECT t.ok('busca sin tildes', (SELECT count(*) FROM patients
  WHERE search_name LIKE '%' || normalize_text('FERNANDEZ') || '%') = 1);
SELECT t.ok('busca por teléfono parcial', (SELECT count(*) FROM patients WHERE phone_digits LIKE '%0001%') = 2);

-- ── Turnos ──
INSERT INTO appointments (id, organization_id, professional_id, starts_at, ends_at, original_text) VALUES
  (t.id('a1'), t.id('corvera'), t.id('p_titular'), '2027-01-04 09:00-04', '2027-01-04 10:00-04', 'María Botox');
SELECT t.ok('reserva rápida queda básica y numerada', completeness = 'basic' AND number = 1)
  FROM appointments WHERE id = t.id('a1');
SELECT t.fails('doble reserva', '23P01', $$
  INSERT INTO app.appointments (organization_id, professional_id, starts_at, ends_at)
  VALUES (t.id('corvera'), t.id('p_titular'), '2027-01-04 09:30-04', '2027-01-04 10:30-04')$$, 'no_double_booking');
SELECT t.fails('un bloqueo tampoco se encima', '23P01', $$
  INSERT INTO app.appointments (organization_id, kind, professional_id, starts_at, ends_at)
  VALUES (t.id('corvera'), 'block', t.id('p_titular'), '2027-01-04 08:00-04', '2027-01-04 12:00-04')$$);
SELECT t.fails('una persona no fuerza el encimado', '42501', $$
  INSERT INTO app.appointments (organization_id, professional_id, starts_at, ends_at, overlap_review)
  VALUES (t.id('corvera'), t.id('p_titular'), '2027-01-04 09:30-04', '2027-01-04 10:30-04', true)$$, 'import_only');
INSERT INTO appointments (organization_id, professional_id, starts_at, ends_at) VALUES
  (t.id('corvera'), t.id('p_titular'), '2027-01-04 10:00-04', '2027-01-04 11:00-04'),
  (t.id('corvera'), t.id('p_medica2'), '2027-01-04 09:00-04', '2027-01-04 10:00-04');
SELECT t.ok('turnos contiguos y de otra profesional sí entran', (SELECT count(*) FROM appointments) = 3);
SELECT t.fails('paciente de otra organización', '23503', $$
  UPDATE app.appointments SET patient_id = t.id('maria_aurora') WHERE id = t.id('a1')$$);
SELECT t.fails('completar exige paciente y servicio', '23514', $$
  UPDATE app.appointments SET completed_at = now() WHERE id = t.id('a1')$$, 'complete_has_data');
UPDATE appointments SET patient_id = t.id('maria_f') WHERE id = t.id('a1');
SELECT t.ok('con paciente queda identificado', completeness = 'identified') FROM appointments WHERE id = t.id('a1');
UPDATE appointments SET service_id = t.id('toxina'), completed_at = now() WHERE id = t.id('a1');
SELECT t.ok('completo no implica confirmado', completeness = 'complete' AND confirmation = 'not_requested')
  FROM appointments WHERE id = t.id('a1');
SELECT t.fails('el texto original no se pisa', '23514', $$
  UPDATE app.appointments SET original_text = 'otro' WHERE id = t.id('a1')$$, 'immutable');
SELECT t.fails('no hay monto sin seña', '23514', $$
  UPDATE app.appointments SET deposit_amount_cents = 10000 WHERE id = t.id('a1')$$, 'amount_needs_deposit');
SELECT t.fails('señar exige registrar cuándo', '23514', $$
  UPDATE app.appointments SET deposit = 'received' WHERE id = t.id('a1')$$, 'deposit_has_record');
UPDATE appointments SET deposit = 'received', deposit_recorded_at = now(), deposit_recorded_by = t.id('titular')
  WHERE id = t.id('a1');
SELECT t.ok('señar no confirma asistencia', deposit = 'received' AND confirmation = 'not_requested')
  FROM appointments WHERE id = t.id('a1');
SELECT t.ok('se puede señar sin monto', deposit_amount_cents IS NULL) FROM appointments WHERE id = t.id('a1');
UPDATE appointments SET deposit_amount_cents = 10000 WHERE id = t.id('a1');
SELECT t.fails('un bloqueo no lleva seña', '23514', $$
  INSERT INTO app.appointments (organization_id, kind, professional_id, starts_at, ends_at, deposit, deposit_recorded_at)
  VALUES (t.id('corvera'), 'block', t.id('p_titular'), '2027-01-07 09:00-04', '2027-01-07 10:00-04', 'received', now())$$, 'block_has_no_patient');
UPDATE appointments SET confirmation = 'confirmed' WHERE id = t.id('a1');
UPDATE appointments SET starts_at = '2027-01-05 09:00-04', ends_at = '2027-01-05 10:00-04' WHERE id = t.id('a1');
SELECT t.ok('mover exige reconfirmar y conserva paciente',
  confirmation = 'pending' AND schedule_version = 2 AND patient_id = t.id('maria_f') AND version = 7)
  FROM appointments WHERE id = t.id('a1');
SELECT t.touches_nothing('una versión vieja no pisa cambios', $$
  UPDATE app.appointments SET admin_note = 'x' WHERE id = t.id('a1') AND version = 1$$);
UPDATE appointments SET patient_id = t.id('maria_g') WHERE id = t.id('a1');
SELECT t.ok('mover y cambiar la paciente borra la confirmación, no la seña',
  confirmation = 'not_requested' AND deposit = 'received' AND deposit_amount_cents = 10000) FROM appointments WHERE id = t.id('a1');
UPDATE appointments SET patient_id = t.id('maria_f') WHERE id = t.id('a1');
SELECT t.fails('no se borran turnos', '42501', $$DELETE FROM app.appointments$$);

-- ── Equipo ──
SELECT t.as_user('titular_sin_rol_medico', 'corvera');
SELECT t.fails('el titular no se asigna rol médico', '42501', $$
  INSERT INTO app.membership_roles VALUES (t.id('corvera'), t.id('m_admin'), 'DOCTOR')$$);
SELECT t.as_user('recepcion', 'corvera');
SELECT t.ok('recepción ve la agenda', (SELECT count(*) FROM appointments) = 3);
SELECT t.fails('recepción no reparte roles', '42501', $$
  INSERT INTO app.membership_roles VALUES (t.id('corvera'), t.id('m_medica2'), 'OWNER')$$);
INSERT INTO service_aliases VALUES (t.id('corvera'), 'btx', t.id('toxina'));
SELECT t.ok('recepción edita abreviaturas', (SELECT count(*) FROM service_aliases) = 1);
SELECT t.touches_nothing('recepción no cambia el catálogo', $$UPDATE app.services SET name = 'x'$$);
SELECT t.ok('recepción no lee la auditoría', (SELECT count(*) FROM audit_events) = 0);

-- ── Invitaciones ──
SELECT t.as_user('titular', 'corvera');
INSERT INTO invitations (organization_id, email, roles, token_hash, invited_by, expires_at) VALUES
  (t.id('corvera'), 'nueva@example.test',   '{RECEPTIONIST}', 'tok1', t.id('titular'), now() + interval '1 day'),
  (t.id('corvera'), 'titular@example.test', '{DOCTOR}',       'tok2', t.id('titular'), now() + interval '1 day');
SELECT t.fails('nadie acepta su propia invitación', '42501', $$SELECT app.accept_invitation('tok2')$$);
SELECT t.as_user('aurora_dra', '');
SELECT t.fails('ni la de otro correo', '42501', $$SELECT app.accept_invitation('tok1')$$);
SELECT t.as_user('nueva', '');
SELECT t.ok('la destinataria sí', accept_invitation('tok1') = t.id('corvera'));
SELECT t.fails('una sola vez', '42501', $$SELECT app.accept_invitation('tok1')$$);

-- ── Plataforma ──
RESET ROLE; SET ROLE app_platform;
SELECT t.as_user('root', '');
SELECT t.ok('super admin ve instituciones', (SELECT count(*) FROM organizations) = 2);
SELECT t.fails('super admin no ve pacientes', '42501', $$SELECT 1 FROM app.patients$$);
SELECT t.fails('super admin no suma otra titular a un consultorio en marcha', '42501', $$
  INSERT INTO app.invitations (organization_id, email, roles, invited_by, expires_at)
  VALUES (t.id('corvera'), 'otra@x.test', '{OWNER,DOCTOR}', t.id('root'), now() + interval '1 day')$$);
SELECT t.fails('nadie se da la administración general desde la app', '42501', $$SELECT app.set_platform_admin('titular@x.test')$$);
SELECT t.fails('ni escribiendo en la tabla', '42501', $$INSERT INTO app.platform_role_assignments VALUES (t.id('titular'), 'SUPER_ADMIN')$$);
SELECT t.as_user('titular', '');
SELECT t.ok('quien no es super admin no ve instituciones por esa vía', (SELECT count(*) FROM organizations) = 0);

-- ── Eventos ──
RESET ROLE; SET ROLE app_api;
SELECT t.as_user('titular', 'corvera');
SELECT emit_event('AppointmentRescheduled', t.id('a1'), '{}') IS NOT NULL AS emitted \gset
RESET ROLE; SET ROLE app_worker;
SELECT t.as_user('', '');
SELECT t.ok('el trabajador recibe solo módulos encendidos', (SELECT array_agg(module_key) FROM claim_deliveries(10)) = '{google_calendar}');
SELECT t.ok('una tarea tomada no se entrega dos veces', (SELECT count(*) FROM claim_deliveries(10)) = 0);
SELECT t.ok('sin organización fijada no ve turnos', (SELECT count(*) FROM appointments) = 0);
SELECT t.as_user('', 'corvera');
INSERT INTO appointments (organization_id, professional_id, starts_at, ends_at, original_text, origin, overlap_review)
VALUES (t.id('corvera'), t.id('p_titular'), '2027-01-05 09:30-04', '2027-01-05 10:30-04', 'Ana', 'google', true);
SELECT t.ok('una importación encimada se guarda en revisión', (SELECT count(*) FROM appointments WHERE overlap_review) = 1);
-- calendarios
INSERT INTO connections (id, organization_id, provider, owner_user_id) VALUES (t.id('cx'), t.id('corvera'), 'google', t.id('titular'));
INSERT INTO external_calendars (id, organization_id, connection_id, external_id, name, professional_id, effect, is_booking_calendar) VALUES
  (t.id('cal'), t.id('corvera'), t.id('cx'), 'consultorio', 'Consultorio', t.id('p_titular'), 'block', true),
  (t.id('per'), t.id('corvera'), t.id('cx'), 'personal', 'Personal', t.id('p_titular'), 'block', false);
INSERT INTO calendar_links (organization_id, calendar_id, external_event_id, appointment_id) VALUES (t.id('corvera'), t.id('cal'), 'ev1', t.id('a1'));
SELECT t.fails('el mismo evento no crea otro vínculo', '23505', $$
  INSERT INTO app.calendar_links (organization_id, calendar_id, external_event_id, appointment_id)
  VALUES (t.id('corvera'), t.id('cal'), 'ev1', t.id('a1'))$$);
INSERT INTO external_busy (id, organization_id, calendar_id, external_event_id, starts_at, ends_at) VALUES
  (t.id('busy'), t.id('corvera'), t.id('per'), 'x', '2027-01-06 15:00-04', '2027-01-06 16:00-04');
INSERT INTO external_busy_private VALUES (t.id('corvera'), t.id('busy'), t.id('titular'), 'Asunto personal');
RESET ROLE; SET ROLE app_api;
SELECT t.as_user('recepcion', 'corvera');
SELECT t.ok('recepción ve el intervalo sin el título',
  (SELECT count(*) FROM external_busy) = 1 AND (SELECT count(*) FROM external_busy_private) = 0);

UPDATE external_busy SET classified_as_block = true;
SELECT t.ok('recepción clasifica un evento', (SELECT classified_as_block FROM external_busy));
SELECT t.fails('pero no le cambia el horario', '42501', $$UPDATE app.external_busy SET ends_at = now()$$);

-- ── Historia y fotos ──
SET search_path = clinical, app;
SELECT t.as_user('titular', 'corvera');
INSERT INTO encounters (id, organization_id, patient_id, professional_id, appointment_id, occurred_at)
VALUES (t.id('e1'), t.id('corvera'), t.id('maria_f'), t.id('p_titular'), t.id('a1'), now());
INSERT INTO encounter_versions (organization_id, encounter_id, patient_id, version, content, author_id)
VALUES (t.id('corvera'), t.id('e1'), t.id('maria_f'), 1, '{"motivo":"x"}', t.id('titular'));
UPDATE encounter_versions SET content = '{"motivo":"y"}', locked_at = now();
SELECT t.fails('una atención cerrada no se edita', '23514', $$UPDATE clinical.encounter_versions SET content = '{}'$$, 'immutable');
SELECT t.fails('cerrar exige una decisión', '23514', $$UPDATE clinical.encounters SET closed_at = now()$$);
UPDATE encounters SET outcome = 'on_demand', closed_at = now();
SELECT t.fails('ni se borra', '23514', $$DELETE FROM clinical.encounters$$, 'immutable');
SELECT t.fails('una enmienda exige motivo', '23514', $$
  INSERT INTO clinical.encounter_versions (organization_id, encounter_id, patient_id, version, content, author_id, locked_at)
  VALUES (t.id('corvera'), t.id('e1'), t.id('maria_f'), 2, '{}', t.id('titular'), now())$$);
SELECT t.fails('nadie firma por otra persona', '42501', $$
  INSERT INTO clinical.clinical_alerts (organization_id, patient_id, detail, recorded_by)
  VALUES (t.id('corvera'), t.id('maria_f'), 'x', t.id('medica2'))$$);
INSERT INTO photos (id, organization_id, patient_id, encounter_id, zone, view, taken_at, content_type, byte_size, sha256, uploaded_by)
VALUES (t.id('f1'), t.id('corvera'), t.id('maria_f'), t.id('e1'), 'frente', 'frontal', now(), 'image/jpeg', 1, 'x', t.id('titular'));
SELECT t.fails('el registro de una foto no se cambia', '42501', $$UPDATE clinical.photos SET sha256 = 'y'$$);
INSERT INTO access_grants (organization_id, patient_id, professional_id, basis, reason, granted_by)
VALUES (t.id('corvera'), t.id('maria_g'), t.id('p_titular'), 'direct_care', 'Consulta sin turno', t.id('titular'));
SELECT t.fails('una foto no se adjunta a la visita de otra paciente', '23503', $$
  INSERT INTO clinical.photos (organization_id, patient_id, encounter_id, zone, view, taken_at, content_type, byte_size, sha256, uploaded_by)
  VALUES (t.id('corvera'), t.id('maria_g'), t.id('e1'), 'f', 'f', now(), 'image/jpeg', 1, 'x', t.id('titular'))$$);
INSERT INTO image_use_decisions (id, organization_id, patient_id, use, decision, scope, includes_future, evidence, recorded_by) VALUES
  (t.id('d1'), t.id('corvera'), t.id('maria_f'), 'teaching', 'granted', 'photos', true, 'doc', t.id('titular')),
  (t.id('d2'), t.id('corvera'), t.id('maria_f'), 'social_media', 'rejected', 'all', true, 'doc', t.id('titular'));
SELECT t.ok('un permiso por fotos no alcanza a las no elegidas', NOT photo_use_allowed(t.id('f1'), 'teaching'));
INSERT INTO image_use_decision_photos VALUES (t.id('corvera'), t.id('d1'), t.id('maria_f'), t.id('f1'));
SELECT t.ok('permiso docente sí, redes no, sin registrar tampoco',
  photo_use_allowed(t.id('f1'), 'teaching') AND NOT photo_use_allowed(t.id('f1'), 'social_media')
  AND NOT photo_use_allowed(t.id('f1'), 'show_to_patients'));
INSERT INTO photo_copies (organization_id, patient_id, photo_id, use, decision_id, created_by)
VALUES (t.id('corvera'), t.id('maria_f'), t.id('f1'), 'teaching', t.id('d1'), t.id('titular'));
SELECT t.fails('no hay copia para redes', '42501', $$
  INSERT INTO clinical.photo_copies (organization_id, patient_id, photo_id, use, decision_id, created_by)
  VALUES (t.id('corvera'), t.id('maria_f'), t.id('f1'), 'social_media', t.id('d2'), t.id('titular'))$$);
INSERT INTO image_use_decisions (organization_id, patient_id, use, decision, scope, includes_future, evidence, recorded_by)
VALUES (t.id('corvera'), t.id('maria_f'), 'teaching', 'revoked', 'all', true, 'doc', t.id('titular'));
SELECT t.ok('la revocación corta el uso', NOT photo_use_allowed(t.id('f1'), 'teaching'));
SELECT t.fails('[propuesto] inyectable sin lote', '23514', $$
  INSERT INTO clinical.product_applications (organization_id, patient_id, encounter_id, product_name, is_injectable, zone, amount, unit)
  VALUES (t.id('corvera'), t.id('maria_f'), t.id('e1'), 'Toxina', true, 'frente', 10, 'U')$$, 'injectable_needs_lot');

INSERT INTO image_use_decisions (organization_id, patient_id, use, decision, scope, includes_future, evidence, recorded_by)
VALUES (t.id('corvera'), t.id('maria_f'), 'teaching', 'granted', 'all', true, 'doc', t.id('titular'));
SELECT t.fails('un rechazo general no se limita a lo ya tomado', '23514', $$
  INSERT INTO clinical.image_use_decisions (organization_id, patient_id, use, decision, scope, includes_future, evidence, recorded_by)
  VALUES (t.id('corvera'), t.id('maria_f'), 'teaching', 'rejected', 'all', false, 'doc', t.id('titular'))$$);
INSERT INTO image_use_decisions (organization_id, patient_id, use, decision, scope, includes_future, evidence, recorded_by)
VALUES (t.id('corvera'), t.id('maria_f'), 'show_to_patients', 'granted', 'all', false, 'doc', t.id('titular'));
INSERT INTO photos (id, organization_id, patient_id, encounter_id, zone, view, taken_at, content_type, byte_size, sha256, uploaded_by)
VALUES (t.id('f2'), t.id('corvera'), t.id('maria_f'), t.id('e1'), 'frente', 'frontal', now() + interval '1 day', 'image/jpeg', 1, 'x', t.id('titular'));
SELECT t.ok('«todas» sin las próximas no alcanza a una foto posterior',
  photo_use_allowed(t.id('f1'), 'show_to_patients') AND NOT photo_use_allowed(t.id('f2'), 'show_to_patients')
  AND photo_use_allowed(t.id('f2'), 'teaching'));
UPDATE photos SET voided_at = now(), voided_by = t.id('titular'), void_reason = 'Otra persona' WHERE id = t.id('f1');
SELECT t.fails('anular no tiene vuelta atrás', '23514', $$
  UPDATE clinical.photos SET voided_at = NULL, voided_by = NULL, void_reason = NULL WHERE id = t.id('f1')$$, 'immutable');
SELECT t.ok('una foto anulada no sale, aunque haya permiso', NOT photo_use_allowed(t.id('f1'), 'teaching'));
INSERT INTO app.follow_ups (id, organization_id, patient_id, encounter_id, responsible_membership_id, kind, review_on)
VALUES (t.id('s1'), t.id('corvera'), t.id('maria_f'), t.id('e1'), t.id('m_recepcion'), 'control', '2027-02-01');
INSERT INTO follow_up_reasons VALUES (t.id('corvera'), t.id('s1'), t.id('maria_f'), 'Motivo clínico');
-- Consulta abierta sin turno: se descarta, y mientras existe da acceso a su autora.
INSERT INTO encounters (id, organization_id, patient_id, professional_id, occurred_at)
VALUES (t.id('e2'), t.id('corvera'), t.id('maria_g'), t.id('p_titular'), now());
SELECT t.fails('una médica no abre una consulta a nombre de otra', '42501', $$
  INSERT INTO clinical.encounters (organization_id, patient_id, professional_id, occurred_at)
  VALUES (t.id('corvera'), t.id('maria_g'), t.id('p_medica2'), now())$$);
UPDATE access_grants SET revoked_at = now() WHERE patient_id = t.id('maria_g');
SELECT t.ok('una visita propia mantiene el acceso', can_access_patient(t.id('maria_g')));
DELETE FROM encounters WHERE id = t.id('e2');
SELECT t.ok('un borrador se descarta, y sin nada más el acceso termina', NOT can_access_patient(t.id('maria_g')));

SELECT t.as_user('recepcion', 'corvera');
SELECT t.ok('recepción ve el pendiente sin el motivo',
  (SELECT count(*) FROM app.follow_ups) = 1 AND (SELECT count(*) FROM follow_up_reasons) = 0);
SELECT t.ok('recepción no lee historia ni fotos', (SELECT count(*) FROM encounters) + (SELECT count(*) FROM photos) = 0);
SELECT t.as_user('titular_sin_rol_medico', 'corvera');
SELECT t.ok('ser titular no da acceso clínico', (SELECT count(*) FROM encounters) = 0);
SELECT t.as_user('medica2', 'corvera');
SELECT t.ok('otra médica sin relación asistencial no lee', (SELECT count(*) FROM encounters) = 0);
SELECT t.as_user('titular', 'corvera');
INSERT INTO access_grants (organization_id, patient_id, professional_id, basis, reason, granted_by)
VALUES (t.id('corvera'), t.id('maria_f'), t.id('p_medica2'), 'shared_by_colleague', 'Interconsulta', t.id('titular'));
SELECT t.as_user('medica2', 'corvera');
SELECT t.ok('con autorización explícita, sí', (SELECT count(*) FROM encounters) = 1);
INSERT INTO encounters (id, organization_id, patient_id, professional_id, occurred_at)
VALUES (t.id('e3'), t.id('corvera'), t.id('maria_f'), t.id('p_medica2'), now());
SELECT t.as_user('titular', 'corvera');
SELECT t.ok('una colega ve la consulta abierta', (SELECT count(*) FROM encounters WHERE id = t.id('e3')) = 1);
SELECT t.touches_nothing('pero no la descarta', $$DELETE FROM clinical.encounters WHERE id = t.id('e3')$$);
SELECT t.as_user('medica2', 'corvera');

-- ── Revocación ──
RESET ROLE; UPDATE app.memberships SET status = 'suspended' WHERE id = t.id('m_medica2'); SET ROLE app_api;
SELECT t.ok('suspender la membresía corta todo al instante',
  (SELECT count(*) FROM encounters) = 0 AND (SELECT count(*) FROM app.appointments) = 0);
RESET ROLE;
\echo 'Todas las pruebas pasaron.'
