// Building blocks shared by the path modules.
import type { OpenApiObject } from '../types'

export const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` })
export const res = (name: string) => ({ $ref: `#/components/responses/${name}` })
export const uuid = { type: 'string', format: 'uuid' }
export const str = { type: 'string' }
export const int = { type: 'integer' }
export const bool = { type: 'boolean' }
export const obj = (properties: OpenApiObject = {}, required?: string[]) => ({ type: 'object', properties, ...(required ? { required } : {}) })
export const arr = (items: OpenApiObject) => ({ type: 'array', items })

export const idParam = (name: string, description: string) => ({
  name,
  in: 'path',
  required: true,
  description,
  schema: { type: 'string', format: 'uuid' },
})
export const query = (name: string, description: string, schema: OpenApiObject = str) => ({ name, in: 'query', required: false, description, schema })
export const limitParam = {
  name: 'limit',
  in: 'query',
  description: 'Page size, 1 to 100.',
  schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 },
}
export const cursorParam = {
  name: 'cursor',
  in: 'query',
  description: "Opaque cursor from the previous response's `meta.next_cursor`.",
  schema: { type: 'string' },
}

const STATUS: Record<string, string> = {
  BadRequest: '400',
  Unauthorized: '401',
  PlanLimit: '402',
  Forbidden: '403',
  NotFound: '404',
  Conflict: '409',
  RateLimited: '429',
  MetaError: '502',
}
export const errors = (...names: string[]) =>
  Object.fromEntries(names.map((n) => [STATUS[n], res(n)])) as Record<string, OpenApiObject>
export const listOf = (item: string) => ({
  type: 'object',
  properties: { data: { type: 'array', items: ref(item) }, meta: ref('PageMeta') },
})
export const wrap = (item: string) => ({ type: 'object', properties: { data: ref(item) } })
export const json = (schema: OpenApiObject) => ({ 'application/json': { schema } })

/** One operation. `data` describes what sits inside `{ "data": ... }`; `page` marks a cursor-paginated list. */
export function op(o: {
  tag: string
  id: string
  summary: string
  /** Scope the key needs. */
  scope: string
  description?: string
  params?: OpenApiObject[]
  body?: OpenApiObject
  example?: unknown
  examples?: Record<string, { summary: string; value: unknown }>
  data?: OpenApiObject
  page?: boolean
  status?: '200' | '201' | '202'
  errors?: string[]
}): OpenApiObject {
  const params = [...(o.params ?? []), ...(o.page ? [limitParam, cursorParam] : [])]
  const data = o.data ?? { type: 'object' }
  const hasPathId = params.some((p) => p.in === 'path')
  return {
    tags: [o.tag],
    operationId: o.id,
    summary: o.summary,
    description: `${o.description ? `${o.description}\n\n` : ''}Requires the \`${o.scope}\` scope.`,
    ...(params.length ? { parameters: params } : {}),
    ...(o.body
      ? {
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: o.body,
                ...(o.example !== undefined ? { example: o.example } : {}),
                ...(o.examples ? { examples: o.examples } : {}),
              },
            },
          },
        }
      : {}),
    responses: {
      [o.status ?? '200']: {
        description: 'Success.',
        content: json(o.page ? obj({ data: arr(data), meta: ref('PageMeta') }) : obj({ data })),
      },
      ...errors(...(o.errors ?? [...(o.body ? ['BadRequest'] : []), 'Unauthorized', 'Forbidden', ...(hasPathId ? ['NotFound'] : []), 'RateLimited'])),
    },
  }
}
