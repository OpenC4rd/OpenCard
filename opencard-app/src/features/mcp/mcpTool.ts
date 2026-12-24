/** 工具的定义方式和参数检查。检查只认工具里用到的那几种 JSON Schema 写法。 */
import { isRecord } from '../../shared/model/record'

export type McpSchema = {
  type?: 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean' | readonly string[]
  description?: string
  enum?: readonly unknown[]
  const?: unknown
  properties?: Readonly<Record<string, McpSchema>>
  required?: readonly string[]
  additionalProperties?: boolean | McpSchema
  items?: McpSchema
  minItems?: number
  maxItems?: number
  minimum?: number
  maximum?: number
  anyOf?: readonly McpSchema[]
}

export type McpImage = { data: string; mimeType: string }
export type McpToolOutput = { data: unknown; images?: readonly McpImage[] }

export type McpTool = {
  name: string
  title: string
  description: string
  inputSchema: McpSchema
  /** 只读的工具随时能跑；其余的排队，一个做完再做下一个。 */
  readOnly?: boolean
  /** 会删掉或覆盖已有内容。 */
  destructive?: boolean
  run: (args: Record<string, unknown>) => Promise<McpToolOutput>
}

/** 说给 agent 听的失败：它能照着改好再试。 */
export class McpToolError extends Error {}

/** 参数在 `run` 之前已经按 `inputSchema` 查过，所以这里可以直接给出类型。 */
export function defineTool<Args>(
  tool: Omit<McpTool, 'inputSchema' | 'run'> & {
    properties?: McpSchema['properties']
    required?: readonly (keyof Args & string)[]
    run: (args: Args) => Promise<McpToolOutput>
  },
): McpTool {
  const { properties = {}, required, run, ...rest } = tool
  return { ...rest, inputSchema: objectSchema(properties, required), run: args => run(args as Args) }
}

export function objectSchema(
  properties: NonNullable<McpSchema['properties']>,
  required: readonly string[] = [],
  description?: string,
): McpSchema {
  return { type: 'object', ...(description ? { description } : {}), properties, required, additionalProperties: false }
}

function typeOf(value: unknown): string {
  if (value === null) return 'null'
  return Array.isArray(value) ? 'array' : typeof value
}

/** 不合格时返回一句能照着改的话。 */
export function findSchemaProblem(schema: McpSchema, value: unknown, path = 'arguments'): string | null {
  const actual = typeOf(value)
  const expected = schema.type === undefined ? null : [schema.type].flat()
  if (expected && !expected.includes(actual) && !(expected.includes('integer') && Number.isInteger(value))) {
    return `${path} must be ${expected.join(' or ')}, got ${actual}`
  }
  if (schema.enum && !schema.enum.includes(value)) return `${path} must be one of ${JSON.stringify(schema.enum)}`
  if (typeof value === 'number' && (value < (schema.minimum ?? -Infinity) || value > (schema.maximum ?? Infinity))) {
    return `${path} must be between ${schema.minimum ?? '-∞'} and ${schema.maximum ?? '∞'}`
  }
  if (Array.isArray(value)) {
    if (value.length < (schema.minItems ?? 0)) return `${path} needs at least ${schema.minItems} items`
    if (value.length > (schema.maxItems ?? Infinity)) return `${path} takes at most ${schema.maxItems} items`
    for (const [index, item] of value.entries()) {
      const problem = schema.items && findSchemaProblem(schema.items, item, `${path}[${index}]`)
      if (problem) return problem
    }
  }
  if (!isRecord(value)) return null
  const missing = schema.required?.find(key => value[key] === undefined)
  if (missing) return `${path}.${missing} is required`
  for (const [key, child] of Object.entries(value)) {
    const known = schema.properties && Object.prototype.hasOwnProperty.call(schema.properties, key) ? schema.properties[key] : undefined
    if (!known && schema.additionalProperties === false) {
      return `${path}.${key} is not supported; use ${Object.keys(schema.properties ?? {}).join(', ') || 'no arguments'}`
    }
    const rule = known ?? (typeof schema.additionalProperties === 'object' ? schema.additionalProperties : undefined)
    const problem = rule && findSchemaProblem(rule, child, `${path}.${key}`)
    if (problem) return problem
  }
  return null
}
