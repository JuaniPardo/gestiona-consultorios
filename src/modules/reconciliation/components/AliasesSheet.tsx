import { Alert, TagsInput, Text } from '@mantine/core'
import { useState } from 'react'
import { isApiError } from '@/core/http/client'
import { useServices } from '@/modules/catalog/service'
import { Sheet } from '@/shared/Sheet'
import { ErrorState, LoadingState } from '@/shared/states'
import { useSetAliases } from '../service'

/** Diccionario editable: qué significa cada forma de escribir un servicio. */
export function AliasesSheet({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const { data: services, error, refetch } = useServices()
  const save = useSetAliases()
  // Lo recién tocado se muestra enseguida; el resto viene del catálogo.
  const [local, setLocal] = useState<Record<string, string[]>>({})
  return (
    <Sheet opened={opened} onClose={onClose} title="Abreviaturas">
      <Text c="dimmed">
        Cómo se escribe cada servicio al reservar. Escribí una palabra y presioná Enter para sumarla. Se guarda sola.
      </Text>
      {save.error && (
        <Alert color="danger" role="alert">
          {isApiError(save.error) ? save.error.message : 'No se pudo guardar. Probá de nuevo.'}
        </Alert>
      )}
      {error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : !services ? (
        <LoadingState />
      ) : (
        services.map((service) => (
          <TagsInput
            key={service.id}
            size="md"
            label={service.name}
            value={local[service.id] ?? service.aliases}
            onChange={(aliases) => {
              setLocal((current) => ({ ...current, [service.id]: aliases }))
              save.mutate(
                { serviceId: service.id, aliases },
                // Si no se guardó, volver a lo que sí está guardado.
                { onError: () => setLocal(({ [service.id]: _failed, ...rest }) => rest) },
              )
            }}
          />
        ))
      )}
      <div style={{ height: 24 }} />
    </Sheet>
  )
}
