/** 数据表的搜索：选中的和打字找到的都显示，卡牌管列，块和属性管行。只影响显示，导出仍用完整数据。 */
import type { SearchInput } from '../../shared/ui/search/useSearchBar'
import type { CdeDataTableColumn, CdeDataTableFaceGroup, CdeDataTableFieldRow } from './useCdeDataTableModel'

export type DataTableFilterResult = {
  hiddenCards: ReadonlySet<string>
  hiddenRows: ReadonlySet<string>
}

/** 搜索候选的键。同名的块、同名的属性算一项。 */
export const dataTableSearchKey = {
  card: (id: string) => `card:${id}`,
  block: (title: string) => `block:${title}`,
  field: (title: string) => `field:${title}`,
}

/** 不给属性时是块自己的键。 */
export function dataTableRowKey(blockId: string, fieldKey = ''): string {
  return `${blockId}\u0000${fieldKey}`
}

export function formatCellPreview(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

/** 母版是对照用的基准，不会被筛掉。 */
export function filterDataTable(
  columns: readonly CdeDataTableColumn[],
  faces: readonly CdeDataTableFaceGroup[],
  { matches, picked }: SearchInput,
): DataTableFilterResult {
  const blocks = faces.flatMap(face => face.blocks)
  const cards = columns.filter(column => column.kind === 'instance')
  const masterText = (field: CdeDataTableFieldRow): string =>
    formatCellPreview(field.cells.find(cell => cell.kind === 'blueprint')?.value)
  const rows = blocks.flatMap(block => [
    { block, title: '', master: '', key: dataTableRowKey(block.key) },
    ...block.fields.map(field => ({
      block, title: field.title, master: masterText(field), key: dataTableRowKey(block.key, field.key),
    })),
  ])
  const pickedCards = cards.filter(card => picked.has(dataTableSearchKey.card(card.key))).map(card => card.key)
  const pickedRows = rows.filter(({ block, title }) =>
    picked.has(dataTableSearchKey.block(block.title)) || picked.has(dataTableSearchKey.field(title))).map(row => row.key)

  // 打字先找卡牌，和母版一样的内容不算，否则每张牌都会命中；没有卡牌提到它，才当成在找某一行
  const foundCards = new Set(matches ? cards.filter(card => matches(card.title)).map(card => card.key) : [])
  if (matches) {
    for (const field of blocks.flatMap(block => block.fields)) {
      const master = masterText(field)
      for (const { cardId, value } of field.cells) {
        const text = formatCellPreview(value)
        if (text !== master && matches(text)) foundCards.add(cardId)
      }
    }
  }
  const foundRows = matches && foundCards.size === 0
    ? rows.filter(({ block, title, master }) => [block.title, title, master].some(matches)).map(row => row.key) : []

  /** 什么都没找也没选时不隐藏。 */
  const hide = (keys: readonly string[], shown: ReadonlySet<string>, active: boolean): Set<string> =>
    new Set(active ? keys.filter(key => !shown.has(key)) : [])
  return {
    hiddenCards: hide(cards.map(card => card.key), new Set([...pickedCards, ...foundCards]),
      pickedCards.length > 0 || Boolean(matches && foundRows.length === 0)),
    hiddenRows: hide(rows.map(row => row.key), new Set([...pickedRows, ...foundRows]), pickedRows.length + foundRows.length > 0),
  }
}

/** 要显示的卡面、块和属性。块和卡面仍是完整对象：「添加」菜单要靠它们知道已经有了什么。 */
export function visibleDataTableFaces(faces: readonly CdeDataTableFaceGroup[], hidden: ReadonlySet<string> = new Set()) {
  return faces.map(face => ({
    face,
    blocks: face.blocks
      .map(block => ({ block, fields: block.fields.filter(field => !hidden.has(dataTableRowKey(block.key, field.key))) }))
      .filter(({ block, fields }) => fields.length > 0 || !hidden.has(dataTableRowKey(block.key))),
  })).filter(({ blocks }) => hidden.size === 0 || blocks.length > 0)
}
