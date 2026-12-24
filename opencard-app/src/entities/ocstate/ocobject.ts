/** 物体文件夹（`.ocobject`）里的 `object.json`：一种物体的定义，加上它是从哪张牌导出来的。格式见 docs/联机物体结构.md。 */
import { isRecord } from '../../shared/model/record'
import { isOcstateName, objectNames, type OcstateObject } from './ocstate'

/** 一种物体是一个带这个后缀的文件夹，里面是 `object.json` 和图片。 */
export const OBJECT_FOLDER_SUFFIX = '.ocobject'
export const OBJECT_FILE_NAME = 'object.json'

export interface OcobjectSource {
  /** 来源文档，从项目根算起的路径。 */
  document: string
  /** 文档里那张牌的 id；没有卡牌的文档自己就是一个物体，这时不写。 */
  card?: string
  /** 用哪条导出配置导出的，重新导出时照着它来。 */
  profile: string
  /** 导出那一刻这张牌的样子；和现在算出来的不一样，就是牌改过了。 */
  fingerprint: string
}

export interface OcobjectFile extends OcstateObject {
  source?: OcobjectSource
  /** 这张牌要几张；整组放上桌时按它放。 */
  amount: number
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '')

/** 读不出来（不是 JSON、名字不合法）时返回 null；缺的字段取默认值。 */
export function readOcobject(content: string): OcobjectFile | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(content)
  } catch {
    return null
  }
  if (!isRecord(parsed) || !objectNames(parsed).every(isOcstateName)) return null
  const { source, amount } = parsed
  return {
    slots: parsed.slots as OcobjectFile['slots'],
    faces: parsed.faces as OcobjectFile['faces'],
    amount: typeof amount === 'number' && Number.isInteger(amount) && amount >= 0 ? amount : 1,
    ...(isRecord(source) && text(source.document) && { source: {
      document: text(source.document),
      ...(text(source.card) && { card: text(source.card) }),
      profile: text(source.profile),
      fingerprint: text(source.fingerprint),
    } }),
  }
}
