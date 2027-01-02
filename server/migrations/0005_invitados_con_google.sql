-- Alta de personas invitadas que ingresan con Google. La invitación vale por el correo, que Google ya comprobó.
SET ROLE app_owner;
SET search_path = app, extensions;

-- Con Google no hace falta un código secreto: alcanza con demostrar que el correo es propio.
ALTER TABLE invitations ALTER COLUMN token_hash DROP NOT NULL;
-- Volver a invitar reemplaza la invitación anterior.
CREATE UNIQUE INDEX invitations_pending_uq ON invitations (organization_id, lower(email)) WHERE accepted_at IS NULL;
GRANT UPDATE (roles, invited_by, expires_at), DELETE ON invitations TO app_api;
-- Se puede cancelar una pendiente; una aceptada queda como constancia.
CREATE POLICY keep_accepted ON invitations AS RESTRICTIVE FOR DELETE TO app_api USING (accepted_at IS NULL);

-- Da de alta a quien ingresó con Google, solo si tiene invitaciones vigentes a ese correo. La API la llama
-- después de comprobar con el proveedor que el correo está verificado. Sin invitación no crea nada.
CREATE FUNCTION accept_invitations_for_email(p_subject text, p_email text, p_name text) RETURNS void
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
      END IF;
    END IF;

    UPDATE invitations SET accepted_at = now() WHERE id = inv.id;
    INSERT INTO audit_events (organization_id, actor_user_id, source, action, resource_type, resource_id, changes)
    VALUES (inv.organization_id, u.id, 'app', 'team.join', 'membership', m_id,
            jsonb_build_object('roles', to_jsonb(inv.roles), 'invitedBy', inv.invited_by));
  END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION accept_invitations_for_email(text, text, text) TO app_api;

RESET ROLE;
