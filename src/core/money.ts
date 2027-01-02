/** Importes en centavos enteros, para no arrastrar errores de redondeo. */
export type Cents = number

interface MoneyFormat {
  currency: string
  locale: string
}

/** «Bs 150», y «Bs 150,50» solo si hay centavos. */
export function formatMoney(cents: Cents, { currency, locale }: MoneyFormat): string {
  return new Intl.NumberFormat(locale, { style: 'currency', currency, trailingZeroDisplay: 'stripIfInteger' }).format(cents / 100)
}

/** Símbolo de la moneda, para rotular el campo. */
export function currencySymbol({ currency, locale }: MoneyFormat): string {
  const parts = new Intl.NumberFormat(locale, { style: 'currency', currency }).formatToParts(0)
  return parts.find((p) => p.type === 'currency')?.value ?? currency
}

/**
 * Lee un importe escrito a mano. Con tres cifras después del separador son miles
 * (1.500); con una o dos, centavos (100,50 o 100.50). `null` si no se entiende.
 */
export function parseMoney(text: string): Cents | null {
  const match = /^(\d{1,3}(?:[.\s]\d{3})+|\d{1,3}(?:,\d{3})+|\d+)(?:[.,](\d{1,2}))?$/.exec(text.trim())
  if (!match) return null
  return Number(match[1]!.replace(/\D/g, '')) * 100 + Number((match[2] ?? '').padEnd(2, '0'))
}
