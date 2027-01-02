import { Button, FileButton, Group, Stack, Text } from '@mantine/core'
import { useRef } from 'react'
import { isApiError } from '@/core/http/client'
import { IS_DEMO } from '@/core/mode'
import { useSaveAvatar } from '../service'
import type { Patient } from '../types'
import { PatientAvatar } from './PatientAvatar'

/** Foto de perfil opcional. Se guarda al elegirla, aparte del resto de la ficha. */
export function PatientPhotoField({ patient }: { patient: Patient }) {
  const { mutate, isPending, error } = useSaveAvatar(patient.id)
  // Sin esto, volver a elegir el mismo archivo no avisa.
  const resetFile = useRef<() => void>(null)
  const label = patient.avatarId ? 'Cambiar foto' : 'Agregar foto'
  return (
    <Group wrap="nowrap" align="center" gap="md" mb="md">
      <PatientAvatar patient={patient} size={72} />
      <Stack gap={4}>
        <Group gap="sm">
          {IS_DEMO ? (
            <Button variant="default" loading={isPending} onClick={() => mutate('example')}>{label}</Button>
          ) : (
            <FileButton
              resetRef={resetFile} accept="image/jpeg,image/png,image/webp"
              onChange={(file) => file && mutate({ file }, { onSettled: () => resetFile.current?.() })}
            >
              {(props) => <Button {...props} variant="default" loading={isPending}>{label}</Button>}
            </FileButton>
          )}
          {patient.avatarId && (
            <Button variant="subtle" disabled={isPending} onClick={() => mutate('remove')}>Quitar</Button>
          )}
        </Group>
        {error ? (
          <Text size="sm" c="danger" role="alert">
            {isApiError(error) && error.code !== 'network' ? error.message : 'Se cortó la conexión. Probá de nuevo.'}
          </Text>
        ) : (
          <Text size="sm" c="dimmed">
            {IS_DEMO ? 'La demo es pública: pone una ilustración, no una foto.' : 'Opcional. La ve todo el equipo, también recepción. No uses fotos clínicas.'}
          </Text>
        )}
      </Stack>
    </Group>
  )
}
