import { Alert } from '@mantine/core'
import { ImageOff } from 'lucide-react'
import { IS_DEMO } from '@/core/mode'

/** La demo está en una dirección pública. El aviso queda fijo, no se puede cerrar. */
export function DemoNotice({ compact = false }: { compact?: boolean }) {
  if (!IS_DEMO) return null
  // En la captura, el botón para sacar la foto tiene que entrar sin desplazar la pantalla.
  if (compact) return <Alert color="warning" p="sm">Cámara simulada. No cargues fotos de pacientes reales.</Alert>
  return (
    <Alert color="warning" icon={<ImageOff aria-hidden />} title="No cargues fotos de pacientes reales">
      Esta demo es pública. Todas las imágenes son ilustraciones, la cámara está simulada y no se pueden subir archivos.
    </Alert>
  )
}
