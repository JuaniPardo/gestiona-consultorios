import { Button } from '@mantine/core'
import { photoLabel } from '../domain/labels'
import { usePhotoUrl, type PhotoSize } from '../service'
import type { Photo } from '../types'
import classes from './photos.module.css'

/** Imagen privada, pedida con la sesión. Si falla lo dice, nunca queda un hueco mudo. */
export function PhotoImage({ photo, size, decorative = false }: { photo: Photo; size: PhotoSize; decorative?: boolean }) {
  const { url, error, retry } = usePhotoUrl(photo, size)
  return (
    <span className={classes.frame}>
      {url && <img src={url} alt={decorative ? '' : photoLabel(photo)} draggable={false} />}
      {error && (
        <span className={classes.missing}>
          No se pudo abrir
          {/* En la miniatura el recuadro entero ya es un enlace. */}
          {size === 'original' && (
            <Button size="compact-md" variant="default" onClick={retry}>
              Reintentar
            </Button>
          )}
        </span>
      )}
    </span>
  )
}
