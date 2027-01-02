import { newId } from '@/core/ids'
import { encounterContentSchema, type EncounterContentInput } from '../schemas'
import type {
  DraftProcedure,
  Encounter,
  EncounterAmendment,
  EncounterContent,
  EncounterDraftContent,
  Procedure,
  ProcedureTemplate,
} from '../types'

export const emptyContent = (): EncounterDraftContent => ({
  reason: '', objective: '', evaluation: '', procedures: [], indications: '',
})

const parseAmount = (text: string): number => (text.trim() ? Number(text.trim().replace(',', '.')) : NaN)
const writeAmount = (amount: number): string => String(amount).replace('.', ',')

/** Para corregir una visita cerrada con el mismo formulario. */
export const toDraftContent = (content: EncounterContent): EncounterDraftContent => ({
  reason: content.reason,
  objective: content.objective ?? '',
  evaluation: content.evaluation ?? '',
  indications: content.indications ?? '',
  procedures: content.procedures.map((p) => ({
    id: newId(), serviceId: p.serviceId, name: p.name, zoneOptions: p.zones, zones: p.zones, reviewed: true,
    products: p.products.map((x) => ({
      id: newId(), name: x.name, amount: writeAmount(x.amount), unit: x.unit, lot: x.lot ?? '',
    })),
  })),
})

/** La plantilla propone zonas y productos. Zonas tratadas, cantidades y lotes se cargan en cada sesión. */
export const fromTemplate = (template: ProcedureTemplate): DraftProcedure => ({
  id: newId(), serviceId: template.serviceId, name: template.name, zoneOptions: template.zones, zones: [], reviewed: true,
  products: template.products.map((p) => ({ id: newId(), name: p.name, amount: '', unit: p.unit, lot: '' })),
})

/** Repite la estructura de otra visita. La cantidad anterior queda a la vista pero sin cargar. */
export const fromPrevious = (procedure: Procedure, occurredAt: string): DraftProcedure => ({
  id: newId(), serviceId: procedure.serviceId, name: procedure.name,
  zoneOptions: procedure.zones, zones: procedure.zones, copiedFrom: occurredAt, reviewed: false,
  products: procedure.products.map((p) => ({
    id: newId(), name: p.name, amount: '', unit: p.unit, lot: '', previousAmount: `${writeAmount(p.amount)} ${p.unit}`,
  })),
})

export const blankProcedure = (): DraftProcedure => ({
  id: newId(), name: '', zoneOptions: [], zones: [], products: [], reviewed: true,
})

/** Suma las indicaciones de la plantilla sin pisar ni repetir lo escrito. */
export const addIndications = (current: string, extra: string | undefined): string =>
  !extra || current.includes(extra) ? current : [current.trimEnd(), extra].filter(Boolean).join('\n')

export type CheckResult =
  | { content: EncounterContent; problems: null }
  /** Por campo: «reason», «<id del procedimiento>.name», «<id del producto>.amount». */
  | { content: null; problems: Record<string, string> }

/** Lo que falta para cerrar. La usan la pantalla y la API: deciden igual. */
export function checkContent(draft: EncounterDraftContent): CheckResult {
  const input: EncounterContentInput = {
    ...draft,
    procedures: draft.procedures.map((p) => ({
      serviceId: p.serviceId, name: p.name, zones: p.zones,
      products: p.products.map((x) => ({ name: x.name, amount: parseAmount(x.amount), unit: x.unit, lot: x.lot })),
    })),
  }
  const result = encounterContentSchema.safeParse(input)
  const problems: Record<string, string> = {}
  for (const issue of result.error?.issues ?? []) {
    const [field, i, name, j, productField] = issue.path as [string, number?, string?, number?, string?]
    const procedure = field === 'procedures' && i !== undefined ? draft.procedures[i] : undefined
    const product = name === 'products' && j !== undefined ? procedure?.products[j] : undefined
    const key = product ? `${product.id}.${productField}` : procedure ? `${procedure.id}.${name}` : field
    problems[key] ??= issue.message
  }
  for (const p of draft.procedures) if (!p.reviewed) problems[`${p.id}.reviewed`] = 'Confirmá que lo revisaste'
  return result.success && !Object.keys(problems).length
    ? { content: result.data, problems: null }
    : { content: null, problems }
}

/** Versión vigente: la última corrección, o lo escrito al cerrar. */
export function applyAmendments<E extends Encounter, A extends EncounterAmendment>(encounter: E, all: readonly A[]) {
  const amendments = all.filter((a) => a.encounterId === encounter.id).sort((a, b) => a.number - b.number)
  const last = amendments.at(-1)
  const contentOf = ({ reason, objective, evaluation, procedures, indications }: EncounterContent): EncounterContent => ({
    reason, objective, evaluation, procedures, indications,
  })
  return {
    ...encounter,
    ...(last && { objective: undefined, evaluation: undefined, indications: undefined, ...last.content }),
    original: last && contentOf(encounter),
    amendments,
  }
}
