import { Button, Stack, TextInput } from '@mantine/core'
import { useState, type FormEvent } from 'react'
import { Fields } from '@/shared/Fields'
import { Section } from '@/shared/Page'
import { ChangeError, InvitationReady, OwnerFields } from './OwnerFields'
import { fieldErrors, newOrganizationSchema, type FieldErrors } from './schemas'
import { useCreateOrganization, usePlatformOrganizations } from './service'

const EMPTY = { name: '', email: '', isDoctor: true }

export function NewOrganization() {
  const create = useCreateOrganization()
  const { data: organizations } = usePlatformOrganizations(true)
  const [form, setForm] = useState(EMPTY)
  const [errors, setErrors] = useState<FieldErrors>({})

  // El aviso se va si después se corrigió el correo o la persona ya entró.
  const invited = organizations?.find((o) => o.id === create.data?.id)?.invitation?.email

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const result = newOrganizationSchema.safeParse(form)
    setErrors(result.success ? {} : fieldErrors(result.error.issues))
    if (result.success) create.mutate(result.data, { onSuccess: () => setForm(EMPTY) })
  }

  return (
    <Section title="Nuevo consultorio" description="Empieza vacío y separado de los demás. Lo administra la persona que invites.">
      <form onSubmit={submit} noValidate>
        <Stack align="flex-start" maw={480}>
          <Fields disabled={create.isPending}>
            <TextInput
              label="Nombre del consultorio" autoComplete="off"
              value={form.name} onChange={(e) => setForm({ ...form, name: e.currentTarget.value })} error={errors.name}
            />
            <OwnerFields value={form} onChange={(patch) => setForm({ ...form, ...patch })} error={errors.email} />
          </Fields>
          <ChangeError error={create.error} />
          {invited && invited === create.data?.invitation?.email && <InvitationReady email={invited} />}
          <Button type="submit" loading={create.isPending}>Crear e invitar</Button>
        </Stack>
      </form>
    </Section>
  )
}
