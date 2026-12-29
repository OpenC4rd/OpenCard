/** 数据表的搜索框：可以选什么、要隐藏哪些卡牌和行、找到了多少。 */
import { computed, type Ref } from 'vue'
import { getPropertyFieldIcon } from '../../shared/ui/property-editor/propertyFieldRegistry'
import { useSearchBar, type SearchOption, type SearchTranslate } from '../../shared/ui/search/useSearchBar'
import { getBlockPresentation } from './blockPresentation'
import { dataTableRowKey, dataTableSearchKey, filterDataTable } from './dataTableFilter'
import type { CdeDataTableColumn, CdeDataTableFaceGroup } from './useCdeDataTableModel'

export function useCdeDataTableSearch({ columns, faceGroups, translate: t }: {
  columns: Readonly<Ref<readonly CdeDataTableColumn[]>>
  faceGroups: Readonly<Ref<readonly CdeDataTableFaceGroup[]>>
  translate: SearchTranslate
}) {
  const cards = computed(() => columns.value.filter(column => column.kind === 'instance'))
  const options = computed<SearchOption[]>(() => {
    const blocks = faceGroups.value.flatMap(face => face.blocks)
    const all: SearchOption[] = [
      ...cards.value.map(({ key, title }): SearchOption => ({
        key: dataTableSearchKey.card(key), label: title, detail: t('app.search.card'), icon: 'mdiViewDashboardEditOutline',
      })),
      ...blocks.map(({ title, type }): SearchOption => ({
        key: dataTableSearchKey.block(title), label: title, detail: t('app.search.block'), icon: getBlockPresentation(type).icon,
      })),
      ...blocks.flatMap(block => block.fields).map(({ title, definition }): SearchOption => ({
        key: dataTableSearchKey.field(title), label: title, detail: t('app.search.field'), icon: getPropertyFieldIcon(definition),
      })),
    ]
    return [...new Map(all.map(option => [option.key, option])).values()]
  })
  const search = useSearchBar(t, options, input => filterDataTable(columns.value, faceGroups.value, input))
  const { open, result } = search

  return {
    ...search,
    status: computed(() => t('app.search.cards', {
      shown: cards.value.filter(card => !result.value.hiddenCards.has(card.key)).length, total: cards.value.length,
    })),
    /** 要定位的格子被筛掉了就收起搜索。 */
    reveal(cardId: string, blockId: string, fieldKey: string): void {
      const { hiddenCards, hiddenRows } = result.value
      if (hiddenCards.has(cardId) || hiddenRows.has(dataTableRowKey(blockId, fieldKey))) open.value = false
    },
  }
}
