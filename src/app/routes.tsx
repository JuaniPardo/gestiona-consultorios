import { lazy, Suspense } from 'react'
import { Navigate, Route, Routes } from 'react-router'
import { useSession } from '@/core/auth/SessionProvider'
import { AgendaPage } from '@/modules/agenda/pages/AgendaPage'
import { AvailabilityPage } from '@/modules/agenda/pages/AvailabilityPage'
import { ConsultationPage } from '@/modules/clinical/consultation/ConsultationPage'
import { PatientRecordPage } from '@/modules/clinical/PatientRecordPage'
import { PendingPage } from '@/modules/followups/pages/PendingPage'
import { PatientsPage } from '@/modules/patients/pages/PatientsPage'
import { CapturePage } from '@/modules/photos/pages/CapturePage'
import { PhotoPage } from '@/modules/photos/pages/PhotoPage'
import { PhotosPage } from '@/modules/photos/pages/PhotosPage'
import { ReconciliationPage } from '@/modules/reconciliation/pages/ReconciliationPage'
import { CalendarPage } from '@/modules/calendar/CalendarPage'
import { AfterCalendarConsent } from '@/modules/calendar/AfterCalendarConsent'
import { CALENDAR_RETURN_PATH } from '@/modules/calendar/schemas'
import { TeamPage } from '@/modules/team/TeamPage'
import { ErrorState, LoadingState } from '@/shared/states'
import { GOOGLE_RETURN_PATH } from '@/core/auth/google'
import { AfterGoogle } from './GoogleLogin'
import { homePath } from './homePath'
import { OrganizationLayout } from './OrganizationLayout'
import { LoginPage } from './pages/LoginPage'
import { MorePage } from './pages/MorePage'
import { OrganizationsPage } from './pages/OrganizationsPage'
import { PlatformPage } from './pages/PlatformPage'

// El calendario pesa y en el iPhone casi no se usa: se descarga al abrir la semana.
const WeekPage = lazy(() => import('@/modules/agenda/pages/WeekPage'))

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
        <Route path="pacientes/:patientId" element={<PatientRecordPage />} />
        <Route path="pacientes/:patientId/fotos" element={<PhotosPage />} />
        <Route path="pacientes/:patientId/fotos/:photoId" element={<PhotoPage />} />
        <Route path="captura/:linkId" element={<CapturePage />} />
        <Route path="agenda/semana" element={<Suspense fallback={<LoadingState />}><WeekPage /></Suspense>} />
        <Route path="agenda/completar" element={<ReconciliationPage />} />
        <Route path="pacientes/:patientId/consulta/:encounterId" element={<ConsultationPage />} />
        <Route path="pendientes" element={<PendingPage />} />
        <Route path="mas" element={<MorePage />} />
        <Route path="equipo" element={<TeamPage />} />
        <Route path="google-calendar" element={<CalendarPage />} />
      </Route>
      <Route path="/instituciones" element={<OrganizationsPage />} />
      <Route path="/plataforma" element={<PlatformPage />} />
      <Route path={CALENDAR_RETURN_PATH} element={<AfterCalendarConsent home={homePath(session)} />} />
      <Route path={GOOGLE_RETURN_PATH} element={<AfterGoogle session={session} />} />
      <Route path="*" element={<Navigate to={homePath(session)} replace />} />
    </Routes>
  )
}
