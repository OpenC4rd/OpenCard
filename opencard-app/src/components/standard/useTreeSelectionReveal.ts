import { nextTick, watch, type Ref } from 'vue'
import type { OcNodeKey } from '../../shared/ui/node/node.types'

/**
 * 选择或筛选变了就把选中项滚进视野。它的上级可能还没展开，等它出现再滚；
 * 滚过之后，用户自己展开、收起别的节点不再把列表拉回来。
 */
export function useTreeSelectionReveal(options: {
  enabled: () => boolean
  selectedKeys: () => readonly OcNodeKey[]
  filter: () => string
  /** 当前显示的行，每次重建都是新的数组。 */
  entries: Readonly<Ref<readonly unknown[]>>
  isVisible: (key: OcNodeKey) => boolean
  target: Readonly<Ref<OcNodeKey | null>>
  scrollTo: (key: OcNodeKey) => void
}): void {
  let pending = false
  watch(
    [() => options.selectedKeys().join('\u0000'), options.enabled, options.filter, options.entries] as const,
    async ([selection, enabled, filter, entries], [oldSelection, oldEnabled, oldFilter, oldEntries]) => {
      if (selection !== oldSelection || enabled !== oldEnabled || filter !== oldFilter) pending = true
      const key = options.target.value
      // 筛选刚变时列表还是旧的，等新列表出来。
      const outdated = filter !== oldFilter && oldFilter !== undefined && entries === oldEntries
      if (!pending || !enabled || outdated || !key || !options.isVisible(key)) return
      pending = false
      await nextTick()
      options.scrollTo(key)
    },
    { flush: 'post', immediate: true },
  )
}
