-- Lo que necesita la API para conectarse e identificar a quien hace el pedido.

-- Con este usuario se conecta la API. Por sí solo no puede leer nada: en cada transacción
-- elige app_api o app_platform. La contraseña se define al desplegar, nunca acá.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_gateway') THEN
    CREATE ROLE app_gateway NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS;
  END IF;
END $$;
GRANT app_api, app_platform TO app_gateway;

SET ROLE app_owner;
SET search_path = app, extensions;

-- Del identificador del proveedor de acceso a la persona. Una cuenta suspendida no existe.
CREATE FUNCTION user_id_for_subject(p_subject text) RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT id FROM users WHERE auth_subject = p_subject AND status = 'active'
$$;
GRANT EXECUTE ON FUNCTION user_id_for_subject(text) TO app_api, app_platform;

-- La lista de instituciones muestra su marca. Sigue sin acceso a turnos ni pacientes.
CREATE POLICY platform_branding ON organization_branding FOR SELECT TO app_platform
  USING ((SELECT is_super_admin()));
GRANT SELECT ON organization_branding TO app_platform;

RESET ROLE;
