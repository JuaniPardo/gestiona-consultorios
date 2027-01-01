import { Navigate, Route, Routes } from 'react-router'
import { useSession } from '@/core/auth/SessionProvider'
import { AgendaPage } from '@/modules/agenda/pages/AgendaPage'
import { AvailabilityPage } from '@/modules/agenda/pages/AvailabilityPage'
import { PatientContactPage } from '@/modules/patients/pages/PatientContactPage'
import { PatientsPage } from '@/modules/patients/pages/PatientsPage'
import { ErrorState, LoadingState } from '@/shared/states'
import { homePath } from './homePath'
import { OrganizationLayout } from './OrganizationLayout'
import { LoginPage } from './pages/LoginPage'
import { MorePage } from './pages/MorePage'
import { OrganizationsPage } from './pages/OrganizationsPage'
import { PlatformPage } from './pages/PlatformPage'

export function AppRoutes() {
  const { session, isLoading, error, retry } = useSession()
  if (isLoading) return <LoadingState label="Abriendo" />
  if (error) return <ErrorState error={error} onRetry={retry} />
  if (!session) {
    return (
      <Routes>
        <Route path="*" element={<LoginPage />} />
      </Routes>
    )
  }
  return (
    <Routes>
      <Route path="/o/:orgSlug" element={<OrganizationLayout />}>
        <Route index element={<Navigate to="agenda" replace />} />
        <Route path="agenda" element={<AgendaPage />} />
        <Route path="agenda/disponibilidad" element={<AvailabilityPage />} />
        <Route path="pacientes" element={<PatientsPage />} />
        <Route path="pacientes/:patientId" element={<PatientContactPage />} />
        <Route path="mas" element={<MorePage />} />
      </Route>
      <Route path="/instituciones" element={<OrganizationsPage />} />
      <Route path="/plataforma" element={<PlatformPage />} />
      <Route path="*" element={<Navigate to={homePath(session)} replace />} />
    </Routes>
  )
}
