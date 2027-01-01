import { useOrganization } from '@/core/auth/SessionProvider'
import { useProfessionals } from '@/modules/catalog/service'

/** Quien atiende ve su agenda; recepción y titulares, la del primer profesional. */
export function useDefaultProfessional() {
  const { membership } = useOrganization()
  const query = useProfessionals()
  const professional = query.data?.find((p) => p.id === membership.professionalId) ?? query.data?.[0]
  return { ...query, professional }
}
