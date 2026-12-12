/** 按名称筛选节点集合；只影响显示，不改调用方保存的展开状态。 */
import { computed, shallowRef, watch } from 'vue'
import type { OcNodeCollection, OcNodeKey } from './node.types'

/**
 * 筛选的匹配规则，不分大小写：包含关键词就算命中；带 `*`（任意多个字符）或 `?`（一个字符）时，
 * 整个名称符合也算，如 `*.png`。空白关键词返回 null，表示不筛选。
 */
export function createFilterMatcher(query: string): ((text: string) => boolean) | null {
  const needle = query.trim().toLocaleLowerCase()
  if (!needle) return null
  const pattern = /[*?]/.test(needle)
    ? new RegExp(`^${needle.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*+/g, '.*').replace(/\?/g, '.')}$`, 'su')
    : null
  return (text) => {
    const value = text.toLocaleLowerCase()
    return value.includes(needle) || Boolean(pattern?.test(value))
  }
}

/**
 * 留下名称命中的节点和通往它们的上级。下级有命中时只列命中的那些，`openKeys` 就是这些要展开的上级；
 * 自己命中而下级都没命中时，下级照旧完整保留，展开就能看到。
 */
export function filterNodeCollection(data: OcNodeCollection, query: string): {
  data: OcNodeCollection
  openKeys: ReadonlySet<OcNodeKey>
} {
  const matches = createFilterMatcher(query)
  const openKeys = new Set<OcNodeKey>()
  if (!matches) return { data, openKeys }
  const children = new Map(data.children)
  const kept = new Map<OcNodeKey, boolean>()
  const matchesNode = (key: OcNodeKey): boolean => {
    const item = data.items.get(key)
    return Boolean(item && (matches(item.label) || (item.searchText && matches(item.searchText))))
  }
  const keep = (key: OcNodeKey): boolean => {
    const known = kept.get(key)
    if (known !== undefined) return known
    kept.set(key, false)
    const matching = (data.children.get(key) ?? []).filter(keep)
    if (matching.length > 0) {
      children.set(key, matching)
      openKeys.add(key)
    }
    const result = matching.length > 0 || matchesNode(key)
    kept.set(key, result)
    return result
  }
  return { data: { rootKeys: data.rootKeys.filter(keep), items: data.items, children }, openKeys }
}

/** 树的筛选视图：命中的上级默认展开，筛选期间的手动收起只记在这里，换关键词就重来。 */
export function useNodeFilter(source: {
  data: () => OcNodeCollection
  expandedKeys: () => readonly OcNodeKey[]
  query: () => string
}) {
  const filtered = computed(() => filterNodeCollection(source.data(), source.query()))
  const closedKeys = shallowRef<ReadonlySet<OcNodeKey>>(new Set())
  watch(source.query, () => { closedKeys.value = new Set() }, { flush: 'sync' })

  /** 由筛选展开的节点在这里开合并返回 true；其余返回 false，照常交给调用方。 */
  function toggle(key: OcNodeKey): boolean {
    if (!filtered.value.openKeys.has(key)) return false
    const next = new Set(closedKeys.value)
    if (!next.delete(key)) next.add(key)
    closedKeys.value = next
    return true
  }

  return {
    active: computed(() => source.query().trim() !== ''),
    data: computed(() => filtered.value.data),
    expandedKeys: computed(() => {
      const { openKeys } = filtered.value
      if (openKeys.size === 0) return source.expandedKeys()
      return [...new Set([...source.expandedKeys(), ...openKeys])].filter(key => !openKeys.has(key) || !closedKeys.value.has(key))
    }),
    toggle,
  }
}
