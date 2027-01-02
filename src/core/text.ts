/** Minúsculas, sin tildes ni espacios sobrantes. Base de toda comparación de texto. */
export function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/** Solo dígitos, sin el prefijo de país (+591), para comparar teléfonos. */
export function normalizePhone(value: string, countryCode = '591'): string {
  const digits = value.replace(/\D/g, '').replace(/^00/, '')
  return digits.startsWith(countryCode) && digits.length > 8 ? digits.slice(countryCode.length) : digits
}

/** Teléfono parcialmente visible, suficiente para distinguir homónimos. */
export function maskPhone(phone: string): string {
  return `··· ${normalizePhone(phone).slice(-4)}`
}

export function formatPhone(phone: string): string {
  const digits = normalizePhone(phone)
  return digits.length === 8 ? `${digits.slice(0, 4)} ${digits.slice(4)}` : phone
}

export function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1)
}
