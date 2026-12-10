/**
 * 牌桌状态（ocstate v1）的数据结构与读取。格式定义见 docs/联机物体结构.md。
 * 读取只对名字严格：名字不合法整份报错；其余问题留给场景构建时兜底并给出警告。
 */

/** 一种物体是一个带这个后缀的文件夹，里面是 `object.json` 和图片。 */
export const OBJECT_FOLDER_SUFFIX = '.ocobject'

export type OcstateArrange = 'stack' | 'row'

export interface OcstateLayoutSlot {
  x: number
  y: number
  w: number
  h: number
  arrange?: OcstateArrange
}

export interface OcstateFace {
  w: number
  h: number
  image?: string
  layout?: Record<string, OcstateLayoutSlot>
}

export interface OcstateObject {
  slots?: Record<string, object>
  faces?: Record<string, OcstateFace>
}

export interface OcstateEntity {
  object?: string
  face?: string
  rotation?: number
  slots?: Record<string, string[]>
}

export interface OcstateDocument {
  format: 'ocstate'
  version: 1
  root?: string
  objects: Record<string, OcstateObject>
  entities: Record<string, OcstateEntity>
}

export type OcstateReadError =
  | { code: 'invalid-json'; message: string }
  | { code: 'invalid-document' }
  | { code: 'invalid-name'; names: string[] }

export type OcstateReadResult = { ok: true; document: OcstateDocument } | { ok: false; error: OcstateReadError }

const NAME = /^[A-Za-z0-9_-]+$/
export const isOcstateName = (name: string): boolean => NAME.test(name)

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const record = (value: unknown): Record<string, unknown> => (isRecord(value) ? value : {})

/** 每一项都规整成对象，读到奇怪的值时场景构建照常兜底。 */
const recordValues = (value: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(value).map(([key, item]) => [key, record(item)]))

export const hasOwn = (source: object, key: string): boolean => Object.prototype.hasOwnProperty.call(source, key)

/** 只认自己的键，不会把 `toString` 这类原型上的名字当成定义。 */
export const ownEntry = <T>(source: Record<string, T> | undefined, key: unknown): T | undefined =>
  (source && typeof key === 'string' && hasOwn(source, key) ? source[key] : undefined)

/** 文档里所有定义出来的名字：object、entity、槽位、面、layout 的键。 */
function definedNames(objects: Record<string, unknown>, entities: Record<string, unknown>): string[] {
  const names = [...Object.keys(objects), ...Object.keys(entities)]
  for (const object of Object.values(objects)) {
    names.push(...Object.keys(record(record(object).slots)))
    for (const [faceName, face] of Object.entries(record(record(object).faces))) {
      names.push(faceName, ...Object.keys(record(record(face).layout)))
    }
  }
  for (const entity of Object.values(entities)) names.push(...Object.keys(record(record(entity).slots)))
  return names
}

/** 新建文件的内容：一张没有图的空桌子。 */
export function createDefaultOcstateContent(): string {
  const document: OcstateDocument = {
    format: 'ocstate',
    version: 1,
    root: 'table',
    objects: { table: { faces: { default: { w: 600, h: 400 } } } },
    entities: { table: { object: 'table' } },
  }
  return `${JSON.stringify(document, null, 2)}\n`
}

export function readOcstate(text: string): OcstateReadResult {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    return { ok: false, error: { code: 'invalid-json', message: error instanceof Error ? error.message : String(error) } }
  }
  return normalizeOcstate(parsed)
}

/**
 * 从解析好的 JSON 得到文档。entity 和 object 沿用原对象（不复制），
 * 所以对它们的修改会落回原 JSON，写回时未知字段原样保留。
 */
export function normalizeOcstate(parsed: unknown): OcstateReadResult {
  if (!isRecord(parsed)) return { ok: false, error: { code: 'invalid-document' } }
  const objects = record(parsed.objects)
  const entities = record(parsed.entities)
  const invalid = [...new Set(definedNames(objects, entities).filter((name) => !isOcstateName(name)))]
  if (invalid.length) return { ok: false, error: { code: 'invalid-name', names: invalid } }
  return {
    ok: true,
    document: {
      format: 'ocstate',
      version: 1,
      ...(typeof parsed.root === 'string' && { root: parsed.root }),
      objects: recordValues(objects) as Record<string, OcstateObject>,
      entities: recordValues(entities) as Record<string, OcstateEntity>,
    },
  }
}
