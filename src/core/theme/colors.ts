import type { MantineColorsTuple } from '@mantine/core'

type Rgb = [number, number, number]

const parse = (hex: string): Rgb => {
  const value = hex.replace('#', '')
  return [0, 2, 4].map((i) => parseInt(value.slice(i, i + 2), 16)) as Rgb
}

const toHex = (rgb: Rgb): string =>
  `#${rgb.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')}`.toUpperCase()

/** Mezcla `color` con `other`. `amount` = 1 devuelve `other`. */
export const mix = (color: string, other: string, amount: number): string => {
  const a = parse(color)
  const b = parse(other)
  return toHex(a.map((c, i) => c + (b[i]! - c) * amount) as Rgb)
}

const luminance = (hex: string): number => {
  const [r, g, b] = parse(hex).map((c) => {
    const s = c / 255
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }) as Rgb
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export const contrast = (a: string, b: string): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

/** Blanco o casi negro, el que mejor se lea sobre `background`. */
export const readableOn = (background: string): string =>
  contrast('#FFFFFF', background) >= contrast('#1A1D1F', background) ? '#FFFFFF' : '#1A1D1F'

/** Oscurece hasta cumplir el contraste pedido. Protege marcas de tono claro. */
export const ensureContrast = (color: string, background: string, ratio = 4.5): string => {
  let result = color
  for (let i = 0; i < 20 && contrast(result, background) < ratio; i++) result = mix(result, '#000000', 0.1)
  return result
}

/** Escala de Mantine con el color de marca en la posición 6. */
export const buildScale = (hex: string): MantineColorsTuple => [
  mix(hex, '#FFFFFF', 0.93),
  mix(hex, '#FFFFFF', 0.84),
  mix(hex, '#FFFFFF', 0.68),
  mix(hex, '#FFFFFF', 0.5),
  mix(hex, '#FFFFFF', 0.32),
  mix(hex, '#FFFFFF', 0.15),
  hex.toUpperCase(),
  mix(hex, '#000000', 0.15),
  mix(hex, '#000000', 0.28),
  mix(hex, '#000000', 0.4),
]
