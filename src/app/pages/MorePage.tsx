import { Button, Checkbox, Radio, Stack, Text } from '@mantine/core'
import { notifications } from '@mantine/notifications'
import { useState } from 'react'
import { Link } from 'react-router'
import { useOrganization, useSession } from '@/core/auth/SessionProvider'
import { IS_DEMO } from '@/core/mode'
import { TemplatesSheet } from '@/modules/clinical/consultation/TemplatesSheet'
import { Page, Section } from '@/shared/Page'
import { AccountList } from '../AccountList'
import { useDemoSettings, useResetDemo, useUpdateDemoSettings, type DemoSettingsView } from '../demo'

const FAMILY_SOURCE = 'cal_family'

export function MorePage() {
  const { session, signOut } = useSession()
  const { can, organization } = useOrganization()
  const [templatesOpen, setTemplatesOpen] = useState(false)

  return (
    <Page title="Más">
      {can('clinical_records.write') && (
        <Section title="Plantillas" description="Zonas, productos e indicaciones habituales de cada procedimiento.">
          <Button variant="default" onClick={() => setTemplatesOpen(true)}>
            Editar plantillas
          </Button>
          <TemplatesSheet opened={templatesOpen} onClose={() => setTemplatesOpen(false)} />
        </Section>
      )}

      {/* La demo no tiene cuentas reales que invitar. */}
      {!IS_DEMO && can('team.manage') && (
        <Section title="Equipo" description="Quién puede entrar y qué puede hacer.">
          <Button variant="default" component={Link} to={`/o/${organization.slug}/equipo`}>
            Ver e invitar
          </Button>
        </Section>
      )}

      {!IS_DEMO && can('connections.manage') && (
        <Section title="Google Calendar" description="Ver los turnos en el calendario de tu teléfono.">
          <Button variant="default" component={Link} to={`/o/${organization.slug}/google-calendar`}>
            Ver la conexión
          </Button>
        </Section>
      )}

      {session?.user.platformRole && (
        <Section title="Administración general" description="Crear consultorios e invitar a su titular.">
          <Button variant="default" component={Link} to="/plataforma">
            Ver los consultorios
          </Button>
        </Section>
      )}

      {IS_DEMO && <DemoControls />}

      <Button variant="subtle" onClick={signOut}>
        Salir
      </Button>
    </Page>
  )
}

/** Cambiar de rol, ensayar fallas y restablecer: solo existen en la demo. */
function DemoControls() {
  const { data: settings } = useDemoSettings()
  const update = useUpdateDemoSettings()
  const reset = useResetDemo()
  const [confirming, setConfirming] = useState(false)
  return (
    <>
      <Section title="Probar con otro rol" description="Cada cuenta ve solo lo que su rol permite.">
        <AccountList />
      </Section>

      <Section title="Ensayar una falla" description="Sirve para comprobar que no se pierde ni se duplica nada.">
        <Stack gap="md">
          <Radio.Group
            label="Al guardar la próxima vez"
            value={settings?.nextWrite ?? 'ok'}
            onChange={(value) => update.mutate({ nextWrite: value as DemoSettingsView['nextWrite'] })}
          >
            <Stack gap="sm" mt="sm">
              <Radio value="ok" label="Funciona normalmente" />
              <Radio value="reject" label="Falla y no se guarda" />
              <Radio value="lost_response" label="Se guarda, pero se corta la conexión antes de avisar" />
            </Stack>
          </Radio.Group>
          <Checkbox
            label="El calendario familiar no responde"
            checked={settings?.unavailableSourceIds.includes(FAMILY_SOURCE) ?? false}
            onChange={(e) => update.mutate({ unavailableSourceIds: e.currentTarget.checked ? [FAMILY_SOURCE] : [] })}
          />
        </Stack>
      </Section>

      <Section title="Restablecer la demo" description="Borra lo que probaste y vuelve a los datos de ejemplo de hoy.">
        {confirming ? (
          <Stack gap="sm" align="flex-start">
            <Text>Se van a borrar los turnos, pacientes y consultas que cargaste. ¿Seguimos?</Text>
            <Button
              color="danger"
              loading={reset.isPending}
              onClick={() =>
                reset.mutate(undefined, {
                  onSuccess: () => {
                    setConfirming(false)
                    notifications.show({ message: 'La demo volvió a los datos de ejemplo' })
                  },
                })
              }
            >
              Borrar y restablecer
            </Button>
            <Button variant="subtle" onClick={() => setConfirming(false)}>
              Cancelar
            </Button>
          </Stack>
        ) : (
          <Button variant="default" onClick={() => setConfirming(true)}>
            Restablecer demo
          </Button>
        )}
      </Section>
    </>
  )
}
