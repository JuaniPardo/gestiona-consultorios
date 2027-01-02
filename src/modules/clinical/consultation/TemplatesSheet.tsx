import { ActionIcon, Alert, Button, NativeSelect, TagsInput, Text, Textarea, TextInput } from '@mantine/core'
import { Plus, Trash2 } from 'lucide-react'
import { useRef, useState, type FormEvent } from 'react'
import { isApiError } from '@/core/http/client'
import { newId } from '@/core/ids'
import { useServices } from '@/modules/catalog/service'
import { Fields } from '@/shared/Fields'
import { Sheet, SheetFooter } from '@/shared/Sheet'
import { ErrorState, LoadingState } from '@/shared/states'
import { templateInputSchema } from '../schemas'
import { useDeleteTemplate, useSaveTemplate, useTemplates } from '../service'
import type { ProcedureTemplate } from '../types'
import classes from './consultation.module.css'

/** Plantillas por procedimiento. Cambiarlas no modifica ninguna visita: cada una guarda su copia. */
export function TemplatesSheet({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const [editing, setEditing] = useState<ProcedureTemplate | 'new' | null>(null)
  const { data: templates, error, refetch } = useTemplates()
  return (
    <Sheet
      opened={opened}
      onClose={() => {
        setEditing(null)
        onClose()
      }}
      title={editing ? (editing === 'new' ? 'Nueva plantilla' : 'Editar plantilla') : 'Plantillas'}
    >
      {editing ? (
        <TemplateForm current={editing === 'new' ? undefined : editing} onDone={() => setEditing(null)} />
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : !templates ? (
        <LoadingState />
      ) : (
        <>
          <Text c="dimmed">Zonas, productos e indicaciones habituales. Las cantidades se cargan en cada sesión.</Text>
          <div>
            {templates.map((template) => (
              <div key={template.id} className={classes.template}>
                <div>
                  <p>{template.name}</p>
                  <p className={classes.hint}>{template.zones.join(', ')}</p>
                </div>
                <Button variant="subtle" aria-label={`Editar ${template.name}`} onClick={() => setEditing(template)}>
                  Editar
                </Button>
              </div>
            ))}
          </div>
          <SheetFooter>
            <Button size="lg" variant="light" onClick={() => setEditing('new')}>
              Nueva plantilla
            </Button>
          </SheetFooter>
        </>
      )}
    </Sheet>
  )
}

function TemplateForm({ current, onDone }: { current?: ProcedureTemplate; onDone: () => void }) {
  const { data: services = [] } = useServices()
  const save = useSaveTemplate()
  const remove = useDeleteTemplate()
  const idempotencyKey = useRef(newId())
  const [confirming, setConfirming] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [values, setValues] = useState({
    serviceId: current?.serviceId ?? '',
    name: current?.name ?? '',
    zones: current?.zones ?? [],
    products: (current?.products ?? []).map((p) => ({ id: newId(), ...p })),
    indications: current?.indications ?? '',
  })
  const set = (patch: Partial<typeof values>) => {
    setValues((v) => ({ ...v, ...patch }))
    setErrors({})
  }
  const setProduct = (id: string, patch: { name?: string; unit?: string }) =>
    set({ products: values.products.map((p) => (p.id === id ? { ...p, ...patch } : p)) })

  const error = save.error ?? remove.error
  const locked = isApiError(save.error, 'network')
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const input = {
      ...values, serviceId: values.serviceId || undefined, products: values.products.map(({ name, unit }) => ({ name, unit })),
    }
    const result = templateInputSchema.safeParse(input)
    if (!result.success) {
      return setErrors(Object.fromEntries(result.error.issues.map((i) => [i.path.join('.'), i.message])))
    }
    save.mutate({ current, input, idempotencyKey: idempotencyKey.current }, { onSuccess: onDone })
  }

  return (
    <form onSubmit={submit} noValidate style={{ display: 'contents' }}>
      <Fields disabled={locked || save.isPending || remove.isPending}>
        <TextInput label="Procedimiento" value={values.name} onChange={(e) => set({ name: e.currentTarget.value })} error={errors.name} autoComplete="off" />
        <NativeSelect
          label="Servicio del catálogo"
          description="Opcional"
          value={values.serviceId}
          onChange={(e) => set({ serviceId: e.currentTarget.value })}
          data={[{ value: '', label: 'Ninguno' }, ...services.map((s) => ({ value: s.id, label: s.name }))]}
        />
        <TagsInput
          label="Zonas para elegir"
          description="Escribí una y presioná Enter"
          size="md"
          value={values.zones}
          onChange={(zones) => set({ zones })}
          acceptValueOnBlur
        />
        {values.products.map((p, i) => (
          <div key={p.id} className={classes.withRemove} style={{ gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1fr) auto' }}>
            <TextInput label="Producto" value={p.name} onChange={(e) => setProduct(p.id, { name: e.currentTarget.value })} error={errors[`products.${i}.name`]} autoComplete="off" />
            <TextInput label="Unidad" value={p.unit} onChange={(e) => setProduct(p.id, { unit: e.currentTarget.value })} error={errors[`products.${i}.unit`]} autoComplete="off" />
            <ActionIcon aria-label={`Quitar ${p.name || 'este producto'}`} onClick={() => set({ products: values.products.filter((x) => x.id !== p.id) })}>
              <Trash2 size={20} />
            </ActionIcon>
          </div>
        ))}
        <Button
          variant="subtle"
          px={0}
          style={{ alignSelf: 'flex-start' }}
          leftSection={<Plus size={18} aria-hidden />}
          onClick={() => set({ products: [...values.products, { id: newId(), name: '', unit: '' }] })}
        >
          Agregar producto
        </Button>
        <Textarea label="Indicaciones" description="Opcional" autosize minRows={2} value={values.indications} onChange={(e) => set({ indications: e.currentTarget.value })} error={errors.indications} />
      </Fields>

      {error && (
        <Alert color={locked ? 'warning' : 'danger'} role="alert" title={locked ? 'No sabemos si se guardó' : 'Todavía no está guardado'}>
          {locked ? 'Se cortó la conexión. Tocá «Reintentar»: si ya estaba guardado, no se va a duplicar.' : isApiError(error) ? error.message : 'Algo falló. Probá de nuevo.'}
        </Alert>
      )}
      {confirming && current && (
        <Alert color="danger" title={`¿Quitar la plantilla ${current.name}?`}>
          <Text size="sm" mb="sm">Las visitas ya registradas no cambian.</Text>
          <Button color="danger" loading={remove.isPending} onClick={() => remove.mutate(current.id, { onSuccess: onDone })}>
            Quitar plantilla
          </Button>
        </Alert>
      )}
      <SheetFooter>
        <Button type="submit" size="lg" loading={save.isPending}>
          {locked ? 'Reintentar' : 'Guardar plantilla'}
        </Button>
        {current && !confirming && (
          <Button variant="subtle" color="danger" onClick={() => setConfirming(true)}>
            Quitar
          </Button>
        )}
        <Button variant="subtle" onClick={onDone}>
          Volver
        </Button>
      </SheetFooter>
    </form>
  )
}
