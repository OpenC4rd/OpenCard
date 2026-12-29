/** 字典的搜索：打字找记录键和各语言的内容，也可以选中几条记录。 */
import { computed, type Ref } from 'vue'
import type { projectDictionaryGrid } from '../../features/workspace/model/projectDictionaryGrid'
import { useSearchBar, type SearchOption, type SearchTranslate } from '../../shared/ui/search/useSearchBar'

/** `result` 是要藏起来的记录键。 */
export function useDictionarySearch(grid: Readonly<Ref<ReturnType<typeof projectDictionaryGrid>>>, t: SearchTranslate) {
  const options = computed(() => grid.value.rows.map(({ key }): SearchOption => ({
    key, label: key, detail: t('dictionaryEditor.columns.key'), icon: 'mdiTranslate',
  })))
  const search = useSearchBar(t, options, ({ matches, picked }) => new Set(grid.value.rows
    .filter(({ key, cells }) => (matches || picked.size > 0) && !picked.has(key)
      && !(matches && [key, ...cells.map(cell => cell.value)].some(matches)))
    .map(({ key }) => key)))
  const status = computed(() => {
    const { rows } = grid.value
    return t('app.search.records', { shown: rows.filter(row => !search.result.value.has(row.key)).length, total: rows.length })
  })
  return { ...search, status }
}
