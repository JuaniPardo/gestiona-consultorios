import { useSearchParams } from 'react-router'
import { useOrganization } from '@/core/auth/SessionProvider'
import { isLocalDate, startOfWeek, today, type LocalDate } from '@/core/time'

/** Semana elegida, en la dirección: se conserva al cambiar de vista o recargar. */
export function useWeek() {
  const { organization } = useOrganization()
  const [params, setParams] = useSearchParams()
  const current = startOfWeek(today(organization.timezone))
  const day = params.get('fecha')
  const week = isLocalDate(day) ? startOfWeek(day) : current
  const setWeek = (date: LocalDate) => {
    const next = startOfWeek(date)
    setParams((previous) => {
      const updated = new URLSearchParams(previous)
      updated.delete('turno')
      if (next === current) updated.delete('fecha')
      else updated.set('fecha', next)
      return updated
    })
  }
  return { week, setWeek, isCurrent: week === current, goToCurrent: () => setWeek(current) }
}
