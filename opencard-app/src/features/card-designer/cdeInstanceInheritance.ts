/** 卡牌之间的继承关系：只改 `extends`，合并规则在 `entities/card/instance`。 */
import { resolveInstanceLayers } from '../../entities/card/instance'
import type { CardDocument, CardInstanceRecord } from '../../entities/card/model'

/** 属性行上「跳到值来自的那张牌」，后面跟卡牌 id。 */
export const OPEN_INHERITED_CARD_ACTION_PREFIX = 'open-inherited-card:'

/** 已经继承的、以及会绕成一圈的都不能再继承。 */
export function canInherit(document: CardDocument, instance: CardInstanceRecord, parent: CardInstanceRecord): boolean {
  return !instance.extends?.includes(parent.id) && !resolveInstanceLayers(document, parent).includes(instance)
}

/** 把几张牌加为 `instance` 的继承项，不给 `index` 就放在最后；返回有没有真的加上。 */
export function inheritFrom(
  document: CardDocument,
  instance: CardInstanceRecord,
  parentIds: readonly string[],
  index = instance.extends?.length ?? 0,
): boolean {
  const added = document.instances
    .filter(candidate => parentIds.includes(candidate.id) && canInherit(document, instance, candidate))
    .map(candidate => candidate.id)
  if (added.length === 0) return false
  const next = [...instance.extends ?? []]
  next.splice(index, 0, ...added)
  instance.extends = next
  return true
}

/** 断开对这些牌的继承。 */
export function stopInheriting(instance: CardInstanceRecord, parentIds: ReadonlySet<string>): void {
  const next = instance.extends?.filter(id => !parentIds.has(id))
  if (next?.length) instance.extends = next
  else delete instance.extends
}

/** 直接或间接继承了这张牌的卡牌数量。 */
export function countDependents(document: CardDocument, instance: CardInstanceRecord): number {
  return document.instances
    .filter(candidate => candidate !== instance && resolveInstanceLayers(document, candidate).includes(instance)).length
}
