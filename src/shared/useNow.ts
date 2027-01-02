import { useEffect, useState } from 'react'
import { nowInstant, type Instant } from '@/core/time'

/** Hora actual. Se actualiza cada minuto y al volver a la app. */
export function useNow(): Instant {
  const [now, setNow] = useState(nowInstant)
  useEffect(() => {
    const update = () => setNow(nowInstant())
    const timer = setInterval(update, 60_000)
    document.addEventListener('visibilitychange', update)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', update)
    }
  }, [])
  return now
}
