/**
 * 牌桌状态（ocstate v1）的数据结构与读取。格式定义见 docs/联机物体结构.md。
 * 读取只对名字严格：名字不合法整份报错；其余问题留给场景构建时兜底并给出警告。
 */

import { isRecord } from '../../shared/model/record'

/** `stack` 叠成一摞，`row` 排成一行，`free` 按各自的坐标自由摆放。 */
export type OcstateArrange = 'stack' | 'row' | 'free'

export interface OcstateLayoutSlot {
  x: number
  y: number
  w: number
  h: number
  arrange?: OcstateArrange
}

/** 不是主人的人看到什么：`count` 只有数量，`hidden` 什么都没有；不写就是都看得见。只在联机时有用。 */
export interface OcstateSlot {
  view?: 'count' | 'hidden'
}

export interface OcstateFace {
  w: number
  h: number
  image?: string
  layout?: Record<string, OcstateLayoutSlot>
}

export interface OcstateObject {
  slots?: Record<string, OcstateSlot>
  faces?: Record<string, OcstateFace>
}

export interface OcstateEntity {
  object?: string
  face?: string
  rotation?: number
  /** 中心点离所在槽位左上角多远（毫米）；只在自由摆放的槽位里有用。 */
  x?: number
  y?: number
  slots?: Record<string, string[]>
  /** 主人的玩家编号，如 `p2`；没有就是没人绑定。 */
  player?: string
  /** 只在主机发来的牌桌里有：看不见里面的「数量」槽位各有几个。 */
  counts?: Record<string, number>
}

/** 引用都换成了定义的牌桌；场景、操作、结构树和属性面板都只认它。 */
export interface OcstateDocument {
  format: 'ocstate'
  version: 1
  root?: string
  objects: Record<string, OcstateObject>
  entities: Record<string, OcstateEntity>
}

/** 文件里写的内容：物体可以内嵌定义，也可以是一条指向 `.ocobject` 文件夹的引用。 */
export interface OcstateFile extends Omit<OcstateDocument, 'objects'> {
  objects: Record<string, OcstateObject | string>
}

export type OcstateReadError =
  | { code: 'invalid-json'; message: string }
  | { code: 'invalid-document' }
  | { code: 'invalid-name'; names: string[] }

export type OcstateReadResult = { ok: true; file: OcstateFile } | { ok: false; error: OcstateReadError }

const NAME = /^[A-Za-z0-9_-]+$/
/** `__proto__` 当键会改掉对象本身，不能用。 */
export const isOcstateName = (name: string): boolean => NAME.test(name) && name !== '__proto__'

const record = (value: unknown): Record<string, unknown> => (isRecord(value) ? value : {})

export const hasOwn = (source: object, key: string): boolean => Object.prototype.hasOwnProperty.call(source, key)

/** 只认自己的键，不会把 `toString` 这类原型上的名字当成定义。 */
export const ownEntry = <T>(source: Record<string, T> | undefined, key: unknown): T | undefined =>
  (source && typeof key === 'string' && hasOwn(source, key) ? source[key] : undefined)

/** 槽位对主人以外的人的呈现方式；不认识的按看得见处理。 */
export const closedView = (slot: OcstateSlot | undefined): OcstateSlot['view'] =>
  (slot?.view === 'count' || slot?.view === 'hidden' ? slot.view : undefined)
/** 有不给别人看的槽位，才值得绑定；玩家面板就是这样的物体。 */
export const hasClosedSlot = (object: OcstateObject | undefined): boolean => Object.values(object?.slots ?? {}).some(closedView)

/** 被放在别的东西里的所有 entity；其余的要么是根，要么不在桌上。 */
export function containedEntities(entities: Readonly<Record<string, OcstateEntity>>): Set<string> {
  return new Set(Object.values(entities).flatMap(({ slots }) => Object.values(slots ?? {}).flatMap(ids => (Array.isArray(ids) ? ids : []))))
}

/** 一个物体定义里的所有名字：槽位、面、layout 的键。 */
export function objectNames(object: unknown): string[] {
  const names = Object.keys(record(record(object).slots))
  for (const [faceName, face] of Object.entries(record(record(object).faces))) {
    names.push(faceName, ...Object.keys(record(record(face).layout)))
  }
  return names
}

/** 新建文件的内容：一张没有图的空桌子，整个桌面都能随意摆放。 */
export function createDefaultOcstateContent(): string {
  const size = { w: 600, h: 400 }
  const file: OcstateFile = {
    format: 'ocstate',
    version: 1,
    root: 'table',
    objects: { table: {
      slots: { area: {} },
      faces: { default: { ...size, layout: { area: { x: 0, y: 0, ...size, arrange: 'free' } } } },
    } },
    entities: { table: { object: 'table' } },
  }
  return `${JSON.stringify(file, null, 2)}\n`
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

/** 容器里的每一项都规整成对象（`keep` 认得的原样留着），读到奇怪的值时场景构建照常兜底。 */
function normalizeEntries<T>(parsed: Record<string, unknown>, key: string, keep: (item: unknown) => boolean): Record<string, T> {
  const entries = record(parsed[key])
  parsed[key] = entries
  for (const [name, item] of Object.entries(entries)) if (!keep(item)) entries[name] = {}
  return entries as Record<string, T>
}

/** 规整解析好的 JSON 并原样返回它（不复制）：之后的修改和增删都落在这份 JSON 上，写回时未知字段原样保留。 */
export function normalizeOcstate(parsed: unknown): OcstateReadResult {
  if (!isRecord(parsed)) return { ok: false, error: { code: 'invalid-document' } }
  const objects = normalizeEntries<OcstateObject | string>(parsed, 'objects', item => isRecord(item) || typeof item === 'string')
  const entities = normalizeEntries<OcstateEntity>(parsed, 'entities', isRecord)
  const names = [
    ...Object.keys(objects), ...Object.keys(entities),
    ...Object.values(objects).flatMap(objectNames),
    ...Object.values(entities).flatMap(entity => Object.keys(record(entity.slots))),
  ]
  const invalid = [...new Set(names.filter(name => !isOcstateName(name)))]
  if (invalid.length) return { ok: false, error: { code: 'invalid-name', names: invalid } }
  return { ok: true, file: parsed as Record<string, unknown> & OcstateFile }
}
