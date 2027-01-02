import { describe, expect, it } from 'vitest'
import { CORVERA } from '@/mocks/seed/corvera'
import { hasPermission, hasPlatformPermission } from './auth/permissions'
import { contrast, readableOn } from './theme/colors'
import { buildTheme, NEUTRAL_BRANDING, resolveBranding } from './theme/theme'
import { localDateOf, localTimeOf, startOfWeek, toInstant } from './time'

describe('permisos', () => {
  it('administrar no concede acceso clínico', () => {
    expect(hasPermission(['OWNER'], 'clinical_records.read')).toBe(false)
    expect(hasPermission(['RECEPTIONIST'], 'clinical_records.read')).toBe(false)
    expect(hasPermission(['RECEPTIONIST'], 'clinical_photos.read')).toBe(false)
    expect(hasPermission(['DOCTOR'], 'team.manage')).toBe(false)
  })
  it('los roles de una misma cuenta suman', () => {
    expect(hasPermission(['OWNER', 'DOCTOR'], 'clinical_records.read')).toBe(true)
    expect(hasPermission(['OWNER', 'DOCTOR'], 'team.manage')).toBe(true)
  })
  it('deniega por defecto', () => {
    expect(hasPermission([], 'appointments.read')).toBe(false)
    expect(hasPlatformPermission(undefined, 'platform.organizations.manage')).toBe(false)
  })
})

describe('marca', () => {
  it('completa con el tema neutro lo que falte', () => {
    const brand = resolveBranding({ displayName: 'Otra', colors: { primary: '#7A9A7E' } })
    expect(brand.displayName).toBe('Otra')
    expect(brand.colors.primary).toBe('#7A9A7E')
    expect(brand.colors.navigation).toBe(NEUTRAL_BRANDING.colors.navigation)
    expect(brand.assets).toBeUndefined()
  })
  it.each([
    ['Corvera', CORVERA.branding.colors.primary],
    ['verde salvia', '#9CAF88'],
    ['ciruela', '#6B2D5C'],
    ['amarillo', '#FFE066'],
  ])('el botón principal se lee con %s', (_name, primary) => {
    const theme = buildTheme(resolveBranding({ colors: { primary } }))
    expect(contrast(theme.colors!.brand![6]!, '#FFFFFF')).toBeGreaterThanOrEqual(4.5)
  })
  it('elige texto legible sobre la navegación', () => {
    expect(readableOn('#20343F')).toBe('#FFFFFF')
    expect(readableOn('#F2E8D5')).toBe('#1A1D1F')
  })
})

describe('fechas', () => {
  it('usa la zona del consultorio y no la del dispositivo', () => {
    const instant = toInstant('2027-01-06', '21:00', 'America/La_Paz')
    expect(instant).toBe('2027-01-07T01:00:00.000Z')
    expect(localDateOf(instant, 'America/La_Paz')).toBe('2027-01-06')
    expect(localTimeOf(instant, 'America/La_Paz')).toBe('21:00')
  })
  it('la semana empieza el lunes', () => {
    expect(startOfWeek('2027-01-03')).toBe('2026-12-28')
    expect(startOfWeek('2027-01-04')).toBe('2027-01-04')
  })
})
