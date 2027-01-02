import type { Photo, PhotoView, PhotoZone } from '../types'

export interface ComparableSet {
  zone: PhotoZone
  view: PhotoView
  /** De la más antigua a la más reciente. */
  photos: Photo[]
}

/** Solo se comparan tomas de la misma zona y la misma vista. */
export function comparableSets(photos: readonly Photo[]): ComparableSet[] {
  const sets = new Map<string, ComparableSet>()
  for (const photo of [...photos].sort((a, b) => a.takenAt.localeCompare(b.takenAt))) {
    const key = `${photo.zone}:${photo.view}`
    const set = sets.get(key) ?? { zone: photo.zone, view: photo.view, photos: [] }
    set.photos.push(photo)
    sets.set(key, set)
  }
  return [...sets.values()]
}
