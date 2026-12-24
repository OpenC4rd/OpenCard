/** 生成组合：几列卡牌相乘，每种搭配得到一张继承它们的卡牌。 */
import { amountOf } from '../../entities/card/instance'
import type { CardInstanceRecord } from '../../entities/card/model'

/** 列里的一张卡牌；新建的也先有 id，生成时才真正加进文档。 */
export type CombinationCard = { id: string, name: string }

export type CombinationRequest = {
  columns: readonly (readonly CombinationCard[])[]
  /** 用来组合的卡牌不参与导出。 */
  excludeFromExport: boolean
}

/** 一次最多生成这么多，防止多加一列就卡住。 */
export const MAX_COMBINATIONS = 1000

/** 空列不算；不足两列时没有组合。 */
export function countCombinations(columns: CombinationRequest['columns']): number {
  const sizes = columns.map(column => column.length).filter(Boolean)
  return sizes.length < 2 ? 0 : sizes.reduce((total, size) => total * size, 1)
}

/** 按左边先、上面先的顺序列出全部搭配；`exists` 是已经有卡牌正好继承这几张，改过名也认得。 */
export function listCombinations(
  instances: readonly CardInstanceRecord[],
  columns: CombinationRequest['columns'],
): { cards: readonly CombinationCard[], exists: boolean }[] {
  const keyOf = (ids: readonly string[]) => [...ids].sort().join('\u0000')
  const existing = new Set(instances.map(instance => keyOf(instance.extends ?? [])))
  return columns
    .filter(column => column.length > 0)
    .reduce<CombinationCard[][]>((rows, column) => rows.flatMap(row => column.map(card => [...row, card])), [[]])
    .map(cards => ({ cards, exists: existing.has(keyOf(cards.map(card => card.id))) }))
}

/** 以这几张为继承项的新卡牌。 */
export function createCard(name: string, parents: readonly CombinationCard[] = []): CardInstanceRecord {
  return {
    type: 'card-instance',
    id: createCardId(),
    amount: '1',
    name,
    ...(parents.length > 0 ? { extends: parents.map(parent => parent.id) } : {}),
    data: {},
  }
}

/** 组合出来的卡牌：张数是各来源张数相乘；来源填 0 只是自己不印，不该让整组都没有。 */
export function createCombinedCard(cards: readonly CombinationCard[], instances: readonly CardInstanceRecord[]): CardInstanceRecord {
  const amount = cards.reduce((total, { id }) => total * (amountOf(instances.find(instance => instance.id === id) ?? null) || 1), 1)
  return { ...createCard(combinedName(cards), cards), amount: String(amount) }
}

export function createCardId(): string {
  return `instance-${crypto.randomUUID()}`
}

export function combinedName(cards: readonly CombinationCard[]): string {
  return cards.map(card => card.name).join(' ')
}
