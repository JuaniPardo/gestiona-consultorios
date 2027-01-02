-- Administración general: crear consultorios, invitar a su titular y suspenderlos. Sin acceso a turnos ni pacientes.
SET ROLE app_owner;
SET search_path = app, extensions;

-- Quién administra cada consultorio. Es lo único del equipo que ve la plataforma.
CREATE FUNCTION platform_owners() RETURNS TABLE (organization_id uuid, name text, email text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT m.organization_id, u.full_name, u.email
  FROM memberships m
  JOIN membership_roles r ON r.organization_id = m.organization_id AND r.membership_id = m.id AND r.role = 'OWNER'
  JOIN users u ON u.id = m.user_id AND u.status = 'active'
  WHERE m.status = 'active' AND is_super_admin()
$$;
GRANT EXECUTE ON FUNCTION platform_owners() TO app_platform;

-- El correo propio, para avisar que no se puede invitar a esa misma cuenta.
CREATE FUNCTION current_user_email() RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT email FROM users WHERE id = current_user_id()
$$;
GRANT EXECUTE ON FUNCTION current_user_email() TO app_platform;

-- La plataforma invita solo mientras nadie administra el consultorio. Después, el equipo lo maneja su titular:
-- así la cuenta de administración general no puede abrirse una puerta a un consultorio en marcha.
DROP POLICY platform_invites ON invitations;
CREATE POLICY platform_invites_read ON invitations FOR SELECT TO app_platform
  USING ((SELECT is_super_admin()) AND 'OWNER' = ANY (roles));
CREATE POLICY platform_invites_add ON invitations FOR INSERT TO app_platform
  WITH CHECK ((SELECT is_super_admin()) AND invited_by = (SELECT current_user_id()) AND 'OWNER' = ANY (roles)
              AND organization_id NOT IN (SELECT o.organization_id FROM platform_owners() o));
-- Corregir el correo reemplaza la invitación pendiente.
CREATE POLICY platform_invites_replace ON invitations FOR DELETE TO app_platform
  USING ((SELECT is_super_admin()) AND accepted_at IS NULL AND 'OWNER' = ANY (roles)
         AND organization_id NOT IN (SELECT o.organization_id FROM platform_owners() o));
GRANT DELETE ON invitations TO app_platform;

-- Un consultorio nuevo, listo para usar. Devuelve NULL si la dirección ya está en uso.
CREATE FUNCTION start_organization(p_name text, p_slug text) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, pg_temp AS $$
DECLARE org uuid;
BEGIN
  IF NOT is_super_admin() THEN RAISE EXCEPTION 'platform_only' USING ERRCODE = '42501'; END IF;
  INSERT INTO organizations (name, slug) VALUES (p_name, p_slug) ON CONFLICT (slug) DO NOTHING RETURNING id INTO org;
  IF org IS NULL THEN RETURN NULL; END IF;
  INSERT INTO organization_modules (organization_id, module_key, platform_allowed, org_enabled, changed_by)
  SELECT org, m, true, true, current_user_id() FROM unnest(ARRAY['clinical', 'follow_ups']) m;
  -- Sin ningún servicio no se puede completar un turno, y todavía no hay pantalla para cargarlos.
  INSERT INTO services (organization_id, name, default_duration_min) VALUES (org, 'Consulta', 30), (org, 'Control', 30);
  RETURN org;
END $$;
GRANT EXECUTE ON FUNCTION start_organization(text, text) TO app_platform;

-- Deja a una cuenta como la única de administración general. Solo la puede correr quien administra la base: ningún
-- usuario de la app tiene permiso. En el editor SQL de Supabase: SELECT app.set_platform_admin('correo');
CREATE FUNCTION set_platform_admin(p_email text) RETURNS text
  LANGUAGE plpgsql SET search_path = app, pg_temp AS $$
DECLARE u users;
BEGIN
  SELECT * INTO u FROM users WHERE lower(email) = lower(trim(p_email)) AND status = 'active';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ese correo no tiene una cuenta activa. Primero hay que entrar una vez a la app con esa cuenta.';
  END IF;
  DELETE FROM platform_role_assignments WHERE role = 'SUPER_ADMIN' AND user_id <> u.id;
  INSERT INTO platform_role_assignments (user_id, role) VALUES (u.id, 'SUPER_ADMIN') ON CONFLICT DO NOTHING;
  INSERT INTO audit_events (source, action, resource_type, resource_id) VALUES ('system', 'platform.set_admin', 'user', u.id);
  RETURN 'Listo: ' || u.email || ' es la única cuenta de administración general.';
END $$;

-- Igual que en 0005, con un horario inicial para la primera médica. Da de alta a quien ingresó con Google, solo si tiene invitaciones vigentes a ese correo. La API la llama
-- después de comprobar con el proveedor que el correo está verificado. Sin invitación no crea nada.
CREATE OR REPLACE FUNCTION accept_invitations_for_email(p_subject text, p_email text, p_name text) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, pg_temp AS $$
DECLARE inv invitations; u users; m_id uuid; prof_id uuid;
BEGIN
  FOR inv IN
    SELECT i.* FROM invitations i
    JOIN organizations o ON o.id = i.organization_id AND o.status = 'active'
    WHERE lower(i.email) = lower(p_email) AND i.accepted_at IS NULL AND i.expires_at > now()
      -- Vale mientras quien invitó siga pudiendo invitar.
      AND (EXISTS (SELECT 1 FROM memberships m
                   JOIN membership_roles r ON r.organization_id = m.organization_id AND r.membership_id = m.id AND r.role = 'OWNER'
                   JOIN users iu ON iu.id = m.user_id AND iu.status = 'active'
                   WHERE m.organization_id = i.organization_id AND m.user_id = i.invited_by AND m.status = 'active')
        OR EXISTS (SELECT 1 FROM platform_role_assignments p
                   JOIN users iu ON iu.id = p.user_id AND iu.status = 'active'
                   WHERE p.user_id = i.invited_by AND p.role = 'SUPER_ADMIN'))
    ORDER BY i.id
    FOR UPDATE OF i
  LOOP
    -- Si el correo ya es de otra cuenta no se crea ni se vincula nada.
    INSERT INTO users (auth_subject, email, full_name) VALUES (p_subject, p_email, p_name) ON CONFLICT DO NOTHING;
    SELECT * INTO u FROM users WHERE auth_subject = p_subject AND status = 'active';
    -- Nadie acepta una invitación que emitió.
    CONTINUE WHEN u.id IS NULL OR u.id = inv.invited_by;

    -- Una invitación no reactiva una membresía suspendida: eso lo decide el titular.
    INSERT INTO memberships (organization_id, user_id) VALUES (inv.organization_id, u.id)
    ON CONFLICT (organization_id, user_id) DO UPDATE SET user_id = excluded.user_id
    RETURNING id INTO m_id;
    INSERT INTO membership_roles (organization_id, membership_id, role, granted_by)
    SELECT inv.organization_id, m_id, unnest(inv.roles), inv.invited_by
    ON CONFLICT DO NOTHING;

    -- Quien atiende necesita su agenda. Empieza con el horario que ya usa el consultorio.
    IF 'DOCTOR' = ANY (inv.roles) THEN
      INSERT INTO professionals (organization_id, membership_id, display_name) VALUES (inv.organization_id, m_id, u.full_name)
      ON CONFLICT (organization_id, membership_id) DO NOTHING RETURNING id INTO prof_id;
      IF prof_id IS NOT NULL THEN
        INSERT INTO working_hours (organization_id, professional_id, weekday, starts_at, ends_at)
        SELECT organization_id, prof_id, weekday, starts_at, ends_at FROM working_hours
        WHERE organization_id = inv.organization_id AND professional_id = (
          SELECT h.professional_id FROM working_hours h
          JOIN professionals p ON p.organization_id = h.organization_id AND p.id = h.professional_id AND p.active
          WHERE h.organization_id = inv.organization_id ORDER BY h.professional_id LIMIT 1);
        -- La primera de un consultorio nuevo no tiene de quién copiarlo.
        IF NOT FOUND THEN
          INSERT INTO working_hours (organization_id, professional_id, weekday, starts_at, ends_at)
          SELECT inv.organization_id, prof_id, d, '09:00', '17:00' FROM generate_series(1, 5) d;
        END IF;
      END IF;
    END IF;

    UPDATE invitations SET accepted_at = now() WHERE id = inv.id;
    INSERT INTO audit_events (organization_id, actor_user_id, source, action, resource_type, resource_id, changes)
    VALUES (inv.organization_id, u.id, 'app', 'team.join', 'membership', m_id,
            jsonb_build_object('roles', to_jsonb(inv.roles), 'invitedBy', inv.invited_by));
  END LOOP;
END $$;

RESET ROLE;
