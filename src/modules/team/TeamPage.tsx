import { Alert, Button, Checkbox, Stack, Text, TextInput, VisuallyHidden } from '@mantine/core'
import { useState, type FormEvent } from 'react'
import { ROLE_LABELS } from '@/core/auth/permissions'
import { useOrganization } from '@/core/auth/SessionProvider'
import type { OrganizationRole } from '@/core/auth/types'
import { useGoogleEnabled } from '@/core/auth/useGoogleEnabled'
import { isApiError } from '@/core/http/client'
import { Fields } from '@/shared/Fields'
import { Page, Section } from '@/shared/Page'
import { ErrorState, LoadingState, NoAccessState } from '@/shared/states'
import { useNow } from '@/shared/useNow'
import { invitationSchema } from './schemas'
import { useCancelInvitation, useInvite, useSetMemberStatus, useTeam } from './service'
import classes from './TeamPage.module.css'
import type { TeamInvitation, TeamMember } from './types'

const ROLE_HELP: Record<OrganizationRole, string> = {
  OWNER: 'Agenda, pacientes y administrar el equipo',
  DOCTOR: 'Agenda propia, y la historia y las fotos de sus pacientes',
  RECEPTIONIST: 'Agenda y pacientes, sin historia ni fotos clínicas',
}
const ROLES = Object.keys(ROLE_HELP) as OrganizationRole[]

const rolesText = (roles: OrganizationRole[]) => ROLES.filter((r) => roles.includes(r)).map((r) => ROLE_LABELS[r]).join(' y ')
const messageOf = (error: unknown) => (isApiError(error) ? error.message : 'Algo falló. Probá de nuevo.')

export function TeamPage() {
  const { can } = useOrganization()
  const { data, error, refetch } = useTeam()
  const google = useGoogleEnabled()
  if (!can('team.manage')) return <NoAccessState />
  return (
    <Page title="Equipo">
      {google === false && (
        <Alert color="warning" mb="lg">
          El ingreso con Google todavía no está activado. Podés invitar, pero nadie va a poder aceptar hasta que se active.
        </Alert>
      )}
      <InviteForm />
      {!data ? (error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <LoadingState />) : (
        <>
          {data.invitations.length > 0 && (
            <Section title="Invitaciones sin aceptar">
              <ul className={classes.list}>{data.invitations.map((i) => <InvitationRow key={i.id} invitation={i} />)}</ul>
            </Section>
          )}
          <Section title="Con acceso">
            <ul className={classes.list}>{data.members.map((m) => <MemberRow key={m.id} member={m} />)}</ul>
          </Section>
        </>
      )}
    </Page>
  )
}

function InviteForm() {
  const invite = useInvite()
  const [email, setEmail] = useState('')
  const [roles, setRoles] = useState<OrganizationRole[]>([])
  const [errors, setErrors] = useState<Record<string, string>>({})

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const result = invitationSchema.safeParse({ email, roles })
    setErrors(result.success ? {} : Object.fromEntries(result.error.issues.map((i) => [String(i.path[0]), i.message])))
    if (!result.success) return
    invite.mutate(result.data, {
      onSuccess: () => {
        setEmail('')
        setRoles([])
      },
    })
  }

  return (
    <Section title="Invitar" description="Entra con su cuenta de Google. Nadie más que ese correo puede usar la invitación.">
      <form onSubmit={submit} noValidate>
        <Stack align="flex-start" maw={480}>
          <Fields disabled={invite.isPending}>
            <TextInput
              label="Correo de Google" type="email" inputMode="email" autoCapitalize="none" autoComplete="off"
              value={email} onChange={(e) => setEmail(e.currentTarget.value)} error={errors.email}
            />
            <Checkbox.Group label="Qué puede hacer" value={roles} onChange={(v) => setRoles(v as OrganizationRole[])} error={errors.roles}>
              <Stack gap="sm" my="sm">
                {ROLES.map((role) => <Checkbox key={role} value={role} label={ROLE_LABELS[role]} description={ROLE_HELP[role]} />)}
              </Stack>
            </Checkbox.Group>
          </Fields>
          {invite.error && <Alert color="danger" role="alert">{messageOf(invite.error)}</Alert>}
          {invite.data && (
            <Alert color="success" role="status" title="Invitación lista">
              No se envía ningún correo: avisale a {invite.data.email} que entre a {window.location.origin} y toque «Continuar con Google».
            </Alert>
          )}
          <Button type="submit" loading={invite.isPending}>Invitar</Button>
        </Stack>
      </form>
    </Section>
  )
}

function InvitationRow({ invitation }: { invitation: TeamInvitation }) {
  const { organization } = useOrganization()
  const cancel = useCancelInvitation()
  const now = useNow()
  const day = new Date(invitation.expiresAt).toLocaleDateString('es', { day: 'numeric', month: 'long', timeZone: organization.timezone })
  return (
    <li className={classes.row}>
      <div className={classes.person}>
        <Text fw={600}>{invitation.email}</Text>
        <Text size="sm" c="dimmed">
          {rolesText(invitation.roles)} · {invitation.expiresAt < now ? `Venció el ${day}. Volvé a invitar ese correo.` : `Vence el ${day}`}
        </Text>
        {cancel.error && <Text size="sm" c="danger" role="alert">{messageOf(cancel.error)}</Text>}
      </div>
      <Button variant="subtle" loading={cancel.isPending} onClick={() => cancel.mutate(invitation.id)}>
        Cancelar<VisuallyHidden> la invitación de {invitation.email}</VisuallyHidden>
      </Button>
    </li>
  )
}

function MemberRow({ member }: { member: TeamMember }) {
  const change = useSetMemberStatus()
  const suspended = member.status === 'suspended'
  return (
    <li className={classes.row}>
      <div className={classes.person}>
        <Text fw={600}>
          {member.name}{member.isSelf && ' (vos)'}{suspended && ' · Acceso suspendido'}
        </Text>
        <Text size="sm" c="dimmed">{[member.email, rolesText(member.roles)].filter(Boolean).join(' · ')}</Text>
        {change.error && <Text size="sm" c="danger" role="alert">{messageOf(change.error)}</Text>}
      </div>
      {!member.isSelf && (
        <Button
          variant="subtle" color={suspended ? undefined : 'danger'} loading={change.isPending}
          onClick={() => change.mutate({ id: member.id, status: suspended ? 'active' : 'suspended' })}
        >
          {suspended ? 'Devolver acceso' : 'Suspender'}<VisuallyHidden> a {member.name}</VisuallyHidden>
        </Button>
      )}
    </li>
  )
}
