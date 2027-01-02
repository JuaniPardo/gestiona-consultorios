import type { PhotoView, PhotoZone } from '../types'

/**
 * Dibujo esquemático que ocupa el lugar de una foto. Todo sale de estos números:
 * no representa a nadie y no es una referencia clínica.
 */
export interface IllustrationSpec {
  zone: PhotoZone
  view: PhotoView
  /** 0 a 1: cuánto se marcan las líneas de expresión. */
  lines: number
  /** 0 a 1: volumen de los labios. */
  lips: number
  /** Cambia el encuadre y la luz, como al repetir una toma. */
  variant: number
  /** Elige los colores. */
  palette: number
}

/** Aspecto de toda toma nueva. */
export const CAPTURE_LOOK = { lines: 0.15, lips: 0.8 }

/** Los mismos colores para todas las fotos de una paciente. No dicen nada sobre ella. */
export const paletteOf = (patientId: string): number => [...patientId].reduce((sum, char) => sum + char.charCodeAt(0), 0)

const PALETTES = [
  { skin: '#E3B695', shade: '#CF9C7A', hair: '#4A3328', lip: '#B9645F' },
  { skin: '#C98F68', shade: '#B1774F', hair: '#2B211D', lip: '#96504A' },
  { skin: '#F0CDB2', shade: '#DDB091', hair: '#8A5A3A', lip: '#C7726D' },
  { skin: '#9C6743', shade: '#835234', hair: '#1F1917', lip: '#7B3F3B' },
]

/** Recorte de cada zona sobre un lienzo de 400 × 500: x, y, ancho. El alto guarda la proporción 4:5. */
const CROPS: Record<PhotoZone, [number, number, number]> = {
  full_face: [0, 0, 400],
  upper_third: [122, 88, 156],
  eyes: [120, 125, 160],
  cheeks: [85, 165, 230],
  lips: [130, 265, 140],
  jawline: [90, 235, 220],
  neck: [70, 260, 260],
  body: [0, 0, 400],
}

const line = (d: string, opacity: number, color: string, width = 2) =>
  opacity <= 0.02 ? '' : `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" opacity="${opacity.toFixed(2)}"/>`

type Colors = (typeof PALETTES)[number]

/** `turn` 0 es de frente; 1 es tres cuartos mirando a la derecha del dibujo. */
function face({ lines, lips }: IllustrationSpec, c: Colors, turn: 0 | 1): string {
  const d = turn * 26
  const far = 1 - turn * 0.25
  const eye = (x: number, w: number) =>
    `<path d="M${x - 24 * w} 205 Q${x} ${188} ${x + 24 * w} 205 Q${x} 219 ${x - 24 * w} 205Z" fill="#fff"/>` +
    `<circle cx="${x + turn * 5}" cy="204" r="8" fill="${c.hair}"/>` +
    `<path d="M${x - 26 * w} 180 Q${x} 166 ${x + 28 * w} 179" fill="none" stroke="${c.hair}" stroke-width="6" stroke-linecap="round"/>`
  const up = 5 + lips * 9
  const low = 8 + lips * 13
  const m = 200 + d
  return [
    `<path d="M95 250 Q70 70 200 62 Q330 70 305 250 Q318 380 270 420 L130 420 Q82 380 95 250Z" fill="${c.hair}"/>`,
    `<path d="M160 360 L160 440 Q90 462 50 500 L350 500 Q310 462 240 440 L240 360Z" fill="${c.shade}"/>`,
    `<path d="M115 200 Q112 100 200 98 Q288 100 285 200 Q287 300 243 348 Q200 390 157 348 Q113 300 115 200Z" fill="${c.skin}"/>`,
    eye(157 + d, 1),
    eye(243 + d * 0.8, far),
    `<path d="M${m} 205 Q${m + 4 + turn * 12} 250 ${m + 14 + turn * 6} 262 Q${m} 274 ${m - 14} 262" fill="none" stroke="${c.shade}" stroke-width="4" stroke-linecap="round"/>`,
    `<path d="M${m - 34} 312 Q${m - 12} ${312 - up * 1.5} ${m} ${312 - up} Q${m + 12} ${312 - up * 1.5} ${m + 34 * far} 312 Q${m} ${312 + low * 2} ${m - 34} 312Z" fill="${c.lip}"/>`,
    line(`M${m - 32} 312 Q${m} 317 ${m + 32 * far} 312`, 0.6, '#5b2b2b'),
    ...[125, 138, 151].map((y) => line(`M${150 + d} ${y} Q${200 + d} ${y - 8} ${250 + d * 0.6} ${y}`, lines, '#7a4f38', 2.5)),
    line(`M${m - 7} 168 L${m - 5} 188 M${m + 7} 168 L${m + 5} 188`, lines, '#7a4f38', 2.5),
    line('M122 196 L112 190 M122 205 L111 206 M122 213 L113 220', lines * (1 - turn * 0.2), '#7a4f38'),
    turn ? '' : line('M278 196 L288 190 M278 205 L289 206 M278 213 L287 220', lines, '#7a4f38'),
    line(`M${m - 30} 268 Q${m - 44} 285 ${m - 42} 302 M${m + 30 * far} 268 Q${m + 44 * far} 285 ${m + 42 * far} 302`, 0.25 + lines * 0.3, '#7a4f38'),
  ].join('')
}

/** Perfil que mira a la derecha del dibujo. */
function profile({ lines, lips }: IllustrationSpec, c: Colors): string {
  const up = 266 + lips * 8
  return [
    `<path d="M110 430 Q60 300 78 190 Q96 62 210 66 Q262 72 268 120 L190 190 L180 420Z" fill="${c.hair}"/>`,
    `<path d="M140 330 L128 450 Q80 465 50 500 L300 500 Q262 462 222 444 L222 360Z" fill="${c.shade}"/>`,
    `<path d="M190 110 Q262 92 266 150 L262 185 Q268 205 292 246 Q290 262 268 264 Q270 282 ${up} 292 Q${up + 6} 304 264 308 Q${up + 8} 320 264 330 Q272 352 256 370 Q226 386 180 350 Q140 320 145 220 Q150 130 190 110Z" fill="${c.skin}"/>`,
    `<path d="M264 284 Q${up + 8} 296 ${up + 5} 308 Q${up + 8} 322 262 328 Q250 312 236 309 Q252 300 264 284Z" fill="${c.lip}"/>`,
    `<path d="M224 200 Q242 186 254 202 Q242 212 224 200Z" fill="#fff"/><circle cx="245" cy="201" r="6" fill="${c.hair}"/>`,
    `<path d="M218 176 Q240 164 260 174" fill="none" stroke="${c.hair}" stroke-width="6" stroke-linecap="round"/>`,
    `<path d="M160 205 Q140 200 146 232 Q152 256 166 246" fill="${c.skin}" stroke="${c.shade}" stroke-width="4"/>`,
    ...[122, 135, 148].map((y) => line(`M222 ${y} Q244 ${y - 5} 262 ${y}`, lines, '#7a4f38', 2.5)),
    line('M214 194 L202 188 M214 203 L201 204 M214 211 L203 218', lines, '#7a4f38'),
    line('M262 262 Q244 276 240 296', 0.25 + lines * 0.3, '#7a4f38'),
  ].join('')
}

function torso(c: Colors, turned: boolean): string {
  const w = turned ? 78 : 120
  return (
    `<path d="M170 0 L170 60 Q${200 - w} 80 ${200 - w} 150 L${200 - w * 0.75} 320 L${200 - w * 0.95} 500 L${200 + w * 0.95} 500 L${200 + w * 0.75} 320 L${200 + w} 150 Q${200 + w} 80 230 60 L230 0Z" fill="${c.skin}"/>` +
    line(`M${200 - w * 0.7} 180 L${200 - w * 0.62} 300 M${200 + w * 0.7} 180 L${200 + w * 0.62} 300`, 0.7, c.shade, 4)
  )
}

export function renderIllustration(spec: IllustrationSpec, width = 960): string {
  const c = PALETTES[Math.abs(Math.trunc(spec.palette)) % PALETTES.length]!
  const [x, y, w] = CROPS[spec.zone]
  // De un intento a otro cambian apenas el encuadre y la luz.
  const dx = ((spec.variant % 7) - 3) * (w / 130)
  const dy = ((spec.variant % 5) - 2) * (w / 130)
  const light = ((spec.variant % 11) - 5) / 60
  const h = w * 1.25
  const isProfile = spec.view.startsWith('profile')
  // Se ve el lado nombrado: el perfil derecho de una persona mira a la derecha de la imagen.
  const mirrored = spec.view.endsWith('left')
  const drawing =
    spec.zone === 'body' ? torso(c, spec.view !== 'front') : isProfile ? profile(spec, c) : face(spec, c, spec.view === 'front' ? 0 : 1)
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${width * 1.25}" viewBox="${x} ${y} ${w} ${h}">` +
    `<rect x="-50" y="-50" width="500" height="650" fill="#B9C4C9"/>` +
    `<g transform="translate(${dx.toFixed(1)} ${dy.toFixed(1)})"><g${mirrored ? ' transform="translate(400 0) scale(-1 1)"' : ''}>${drawing}</g></g>` +
    `<rect x="-50" y="-50" width="500" height="650" fill="${light > 0 ? '#fff' : '#000'}" opacity="${Math.abs(light).toFixed(3)}"/>` +
    `<text x="${x + w / 2}" y="${y + h * 0.975}" text-anchor="middle" font-family="sans-serif" font-size="${w / 26}" fill="#20343F">Ilustración de ejemplo</text>` +
    '</svg>'
  )
}
