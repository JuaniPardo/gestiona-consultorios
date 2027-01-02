import { CalendarDays, ListTodo, Menu, UsersRound, type LucideIcon } from 'lucide-react'
import type { Permission } from '@/core/auth/permissions'
import type { ModuleKey } from '@/core/organization/types'

export interface NavigationItem {
  path: string
  label: string
  icon: LucideIcon
  /** Sin el permiso o con el módulo apagado, la entrada no aparece. */
  permission?: Permission
  module?: ModuleKey
}

export const NAVIGATION: NavigationItem[] = [
  { path: 'agenda', label: 'Agenda', icon: CalendarDays, permission: 'appointments.read' },
  { path: 'pacientes', label: 'Pacientes', icon: UsersRound, permission: 'patients.read' },
  { path: 'pendientes', label: 'Pendientes', icon: ListTodo, permission: 'follow_ups.coordinate' },
  { path: 'mas', label: 'Más', icon: Menu },
]
