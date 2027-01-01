import { Navigate, Route, Routes } from 'react-router'
import { useSession } from '@/core/auth/SessionProvider'
import { ErrorState, LoadingState } from '@/shared/states'
import { homePath } from './homePath'
import { OrganizationLayout } from './OrganizationLayout'
import { LoginPage } from './pages/LoginPage'
import { MorePage } from './pages/MorePage'
import { OrganizationsPage } from './pages/OrganizationsPage'
import { PlatformPage } from './pages/PlatformPage'
import { UpcomingPage } from './pages/UpcomingPage'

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
        <Route path="agenda" element={<UpcomingPage title="Agenda" />} />
        <Route path="pacientes" element={<UpcomingPage title="Pacientes" />} />
        <Route path="mas" element={<MorePage />} />
      </Route>
      <Route path="/instituciones" element={<OrganizationsPage />} />
      <Route path="/plataforma" element={<PlatformPage />} />
      <Route path="*" element={<Navigate to={homePath(session)} replace />} />
    </Routes>
  )
}
