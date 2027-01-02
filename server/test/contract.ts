import { readFileSync } from 'node:fs'
import { Ajv2020, type ValidateFunction } from 'ajv/dist/2020.js'
import { parse } from 'yaml'

interface Operation {
  responses: Record<string, unknown>
}
const document = parse(readFileSync('docs/backend/openapi.yaml', 'utf8')) as {
  paths: Record<string, Record<string, Operation>>
}
const ajv = new Ajv2020({ strict: false, allErrors: true, validateFormats: false })
ajv.addSchema(document, 'contrato')

const templates = Object.keys(document.paths).map((path) => ({
  path,
  pattern: new RegExp(`^${path.replace(/\{\w+\}/g, '[^/]+')}$`),
}))
const validators = new Map<string, ValidateFunction | null>()
const escape = (part: string) => encodeURIComponent(part.replace(/~/g, '~0').replace(/\//g, '~1'))

const resolve = (node: unknown): unknown => {
  const ref = (node as { $ref?: string } | undefined)?.$ref
  return ref ? ref.slice(2).split('/').reduce<unknown>((at, key) => (at as Record<string, unknown>)[key], document) : node
}

/** Toda respuesta de la API en las pruebas tiene que estar en el contrato y cumplirlo. */
export function assertContract(method: string, path: string, status: number, body: unknown): void {
  // La más específica primero: «/patients» antes que una con parámetros.
  const template = templates.filter((t) => t.pattern.test(path)).sort((a, b) => a.path.split('{').length - b.path.split('{').length)[0]
  const operation = template && document.paths[template.path]![method.toLowerCase()]
  const name = `${method} ${template?.path ?? path} ${status}`
  const declared = operation?.responses[status]
  if (!declared) throw new Error(`El contrato no describe ${name}`)
  const ref = (declared as { $ref?: string }).$ref
  const pointer = ref ?? `#/paths/${escape(template.path)}/${method.toLowerCase()}/responses/${status}`
  let validate = validators.get(pointer)
  if (validate === undefined) {
    const hasBody = (resolve(declared) as { content?: unknown }).content !== undefined
    validate = hasBody ? ajv.compile({ $ref: `contrato${pointer}/content/application~1json/schema` }) : null
    validators.set(pointer, validate)
  }
  if (validate && !validate(body)) throw new Error(`${name} no cumple el contrato: ${ajv.errorsText(validate.errors)}`)
}
