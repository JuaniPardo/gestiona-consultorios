import { Page } from '@/shared/Page'
import { EmptyState } from '@/shared/states'

export function UpcomingPage({ title }: { title: string }) {
  return (
    <Page title={title}>
      <EmptyState title="Llega en la próxima entrega">La base ya está lista para construir esta pantalla.</EmptyState>
    </Page>
  )
}
