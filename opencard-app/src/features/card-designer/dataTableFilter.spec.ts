import { describe, expect, it } from 'vitest'
import { createFilterMatcher } from '../../shared/ui/node/nodeFilter'
import { dataTableSearchKey as key, filterDataTable, visibleDataTableFaces } from './dataTableFilter'
import type { CdeDataTableColumn, CdeDataTableFaceGroup, CdeDataTableFieldRow } from './useCdeDataTableModel'

const columns: CdeDataTableColumn[] = ['base', 'Fire Dragon', 'Ice Wolf'].map((title, index) => ({
  key: title, title, kind: index === 0 ? 'blueprint' : 'instance', exported: true,
}))
/** 值按 base、Fire Dragon、Ice Wolf 的顺序；和 base 不同就是覆写。 */
function field(key: string, title: string, values: string[]): CdeDataTableFieldRow {
  return {
    key, title, definition: { title, fieldType: 'string' }, definitionEditable: false, resettable: false,
    cells: values.map((value, index) => ({
      identity: `${index}`, cardId: columns[index]!.key, kind: columns[index]!.kind, value,
      inherited: index > 0 && value === values[0], overridden: index > 0 && value !== values[0], readonly: false,
    })),
  } as CdeDataTableFieldRow
}
const faces = [{
  key: 'front', title: 'Front',
  blocks: [
    { key: 'cost', title: 'Cost', type: 'text', fields: [
      field('content', 'Content', ['0', '5', '12']), field('width', 'Width', ['5mm', '5mm', '5mm']),
    ] },
    { key: 'rules', title: 'Rules', type: 'text', fields: [field('content', 'Content', ['', 'Burn', ''])] },
  ],
}] as unknown as CdeDataTableFaceGroup[]

const run = (text: string, ...picked: string[]) => {
  const { hiddenCards, hiddenRows } = filterDataTable(columns, faces, { matches: createFilterMatcher(text), picked: new Set(picked) })
  return {
    cards: columns.filter(column => !hiddenCards.has(column.key)).map(column => column.key),
    rows: visibleDataTableFaces(faces, hiddenRows)
      .flatMap(({ blocks }) => blocks.flatMap(({ block, fields }) => fields.map(field => `${block.key}.${field.key}`))),
  }
}
const allCards = ['base', 'Fire Dragon', 'Ice Wolf']
const allRows = ['cost.content', 'cost.width', 'rules.content']

describe('filterDataTable', () => {
  it('finds cards by name or content and always keeps the blueprint', () => {
    expect(run('')).toEqual({ cards: allCards, rows: allRows })
    expect(run('wolf')).toEqual({ cards: ['base', 'Ice Wolf'], rows: allRows })
    expect(run('burn').cards).toEqual(['base', 'Fire Dragon'])
    expect(run('zzz').cards).toEqual(['base'])
  })

  it('finds blocks and fields when no card mentions the text', () => {
    expect(run('rules')).toEqual({ cards: allCards, rows: ['rules.content'] })
    expect(run('5mm')).toEqual({ cards: allCards, rows: ['cost.width'] })
    expect(run('width')).toEqual({ cards: allCards, rows: ['cost.width'] })
  })

  it('shows everything picked, plus what is being typed', () => {
    expect(run('', key.card('Ice Wolf'))).toEqual({ cards: ['base', 'Ice Wolf'], rows: allRows })
    expect(run('dragon', key.card('Ice Wolf')).cards).toEqual(allCards)
    expect(run('', key.block('Rules'), key.field('Width'))).toEqual({ cards: allCards, rows: ['cost.width', 'rules.content'] })
    expect(run('', key.card('Ice Wolf'), key.block('Rules'))).toEqual({ cards: ['base', 'Ice Wolf'], rows: ['rules.content'] })
  })

  it('keeps empty blocks when nothing is filtered', () => {
    const empty = [{ ...faces[0]!, blocks: [{ ...faces[0]!.blocks[0]!, fields: [] }] }]
    const { hiddenRows } = filterDataTable(columns, empty, { matches: null, picked: new Set() })
    expect(visibleDataTableFaces(empty, hiddenRows)[0]!.blocks).toHaveLength(1)
  })
})
