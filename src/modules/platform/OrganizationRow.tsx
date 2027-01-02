import { Button, Group, Stack, Text, VisuallyHidden } from '@mantine/core'
import { useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { useSession } from '@/core/auth/SessionProvider'
import { IS_DEMO } from '@/core/mode'
import { Fields } from '@/shared/Fields'
import { useNow } from '@/shared/useNow'
import { ChangeError, InvitationReady, OwnerFields } from './OwnerFields'
import classes from './OrganizationRow.module.css'
import { ownerInvitationSchema } from './schemas'
import { useInviteOwner, useSetOrganizationStatus } from './service'
import type { PlatformOrganization } from './types'

export function OrganizationRow({ organization }: { organization: PlatformOrganization }) {
  const { id, name, slug, status, owners, invitation } = organization
  const { session } = useSession()
  const change = useSetOrganizationStatus(id)
  const [open, setOpen] = useState<'invite' | 'suspend' | null>(null)
  const active = status === 'active'
  const isMember = session?.memberships.some((m) => m.organization.id === id)

  const setStatus = (next: PlatformOrganization['status']) => change.mutate(next, { onSuccess: () => setOpen(null) })

  return (
    <li className={classes.row}>
      <div>
        <Text fw={600}>{name}{!active && ' · Suspendido'}</Text>
        <OwnerStatus organization={organization} />
      </div>
      <Group gap="xs">
        {active && isMember && <Button variant="default" component={Link} to={`/o/${slug}`}>Entrar<Of name={name} /></Button>}
        {!IS_DEMO && active && !owners.length && open !== 'invite' && (
          <Button variant="default" onClick={() => setOpen('invite')}>{invitation ? 'Cambiar invitación' : 'Invitar titular'}<Of name={name} /></Button>
        )}
        {!IS_DEMO && (active ? (
          open !== 'suspend' && <Button variant="subtle" color="danger" onClick={() => setOpen('suspend')}>Suspender<Of name={name} /></Button>
        ) : (
          <Button variant="subtle" loading={change.isPending} onClick={() => setStatus('active')}>Reactivar<Of name={name} /></Button>
        ))}
      </Group>
      {active && open === 'suspend' && (
        <Stack gap="sm" align="flex-start" role="group" aria-label={`Suspender ${name}`}>
          <Text>Nadie de {name} va a poder entrar hasta que lo reactives. No se borra nada.</Text>
          <Group gap="xs">
            <Button color="danger" loading={change.isPending} onClick={() => setStatus('suspended')}>Suspender consultorio</Button>
            <Button variant="subtle" onClick={() => setOpen(null)}>Volver</Button>
          </Group>
        </Stack>
      )}
      <ChangeError error={change.error} />
      {active && open === 'invite' && !owners.length && <InviteOwner organization={organization} onClose={() => setOpen(null)} />}
    </li>
  )
}

const Of = ({ name }: { name: string }) => <VisuallyHidden> {name}</VisuallyHidden>

function OwnerStatus({ organization: { owners, invitation } }: { organization: PlatformOrganization }) {
  const now = useNow()
  if (owners.length) {
    return owners.map((o) => <Text key={o.email || o.name} size="sm" c="dimmed">Titular: {[o.name, o.email].filter(Boolean).join(' · ')}</Text>)
  }
  if (!invitation) return <Text size="sm" c="dimmed">Sin titular ni invitación</Text>
  const day = new Date(invitation.expiresAt).toLocaleDateString('es', { day: 'numeric', month: 'long' })
  return (
    <Text size="sm" c="dimmed">
      Invitación a {invitation.email} · {invitation.expiresAt < now ? `Venció el ${day}` : `Sin aceptar, vence el ${day}`}
    </Text>
  )
}

/** Sirve también para corregir el correo o renovar una vencida: reemplaza la anterior. */
function InviteOwner({ organization: { id, invitation }, onClose }: { organization: PlatformOrganization; onClose: () => void }) {
  const invite = useInviteOwner(id)
  const [form, setForm] = useState({ email: invitation?.email ?? '', isDoctor: invitation?.isDoctor ?? true })
  const [error, setError] = useState<string>()

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const result = ownerInvitationSchema.safeParse(form)
    setError(result.error?.issues[0]?.message)
    if (result.success) invite.mutate(result.data)
  }

  if (invite.isSuccess) {
    return (
      <Stack align="flex-start">
        <InvitationReady email={invite.variables.email} />
        <Button variant="subtle" onClick={onClose}>Listo</Button>
      </Stack>
    )
  }
  return (
    <form onSubmit={submit} noValidate>
      <Stack align="flex-start" maw={480}>
        <Fields disabled={invite.isPending}>
          <OwnerFields value={form} onChange={(patch) => setForm({ ...form, ...patch })} error={error} />
        </Fields>
        {invitation && <Text size="sm" c="dimmed">Reemplaza la invitación anterior.</Text>}
        <ChangeError error={invite.error} />
        <Group gap="xs">
          <Button type="submit" loading={invite.isPending}>Invitar</Button>
          <Button variant="subtle" onClick={onClose}>Volver</Button>
        </Group>
      </Stack>
    </form>
  )
}
