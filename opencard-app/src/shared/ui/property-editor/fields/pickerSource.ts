/** 选择器里的一类候选（图标、字体、文件……）：负责给出树，以及节点和字段值的对应关系。 */
import { computed } from 'vue'
import type { IconToken } from '../../icon/iconRegistry'
import type { OcNode, OcNodeCollection, OcNodeKey } from '../../node/node.types'

export interface PickerSource {
  readonly data: OcNodeCollection
  selectedKeys: (value: string) => readonly OcNodeKey[]
  /** 选中这个节点写入的值；只能展开的节点返回 null。 */
  valueOf: (key: OcNodeKey) => string | null
  /** 以下只有按需读取的来源才需要：展开一个节点、定位已选项（返回要展开的上级）、为筛选读完全部。 */
  expand?: (key: OcNodeKey) => void
  reveal?: (value: string) => Promise<readonly OcNodeKey[]>
  loadAll?: () => Promise<void>
}

/** 有 `value` 的是可选项，其余是分组；没有可选项的分组不显示。 */
export type PickerNode = OcNode & { value: string } | {
  key: string
  label: string
  icon: IconToken
  children: readonly PickerNode[]
}

const ENTRY_PREFIX = 'entry::'

/** 候选一次就能全部给出的来源。 */
export function createPickerSource(nodes: () => readonly PickerNode[]): PickerSource {
  const data = computed<OcNodeCollection>(() => {
    const items = new Map<OcNodeKey, OcNode>()
    const children = new Map<OcNodeKey, readonly OcNodeKey[]>()
    const add = (node: PickerNode, parent: string): OcNodeKey[] => {
      if ('value' in node) {
        const key = `${ENTRY_PREFIX}${node.value}`
        items.set(key, node)
        return [key]
      }
      const key = `${parent}/${node.key}`
      const childKeys = node.children.flatMap(child => add(child, key))
      if (childKeys.length === 0) return []
      items.set(key, { label: node.label, visual: { type: 'icon', icon: node.icon } })
      children.set(key, childKeys)
      return [key]
    }
    return { rootKeys: nodes().flatMap(node => add(node, 'group:')), items, children }
  })
  return {
    get data() { return data.value },
    selectedKeys: value => data.value.items.has(`${ENTRY_PREFIX}${value}`) ? [`${ENTRY_PREFIX}${value}`] : [],
    valueOf: key => key.startsWith(ENTRY_PREFIX) && data.value.items.has(key) ? key.slice(ENTRY_PREFIX.length) : null,
  }
}

/** 项目自己的分组直接列出，资源包的收进以包命名的一组。 */
export function groupByPackage<T extends { key: string; label: string; packageKey: string | null }>(
  scopes: readonly T[],
  childrenOf: (scope: T) => readonly PickerNode[],
): PickerNode[] {
  return scopes.flatMap(scope => scope.packageKey
    ? [{ key: scope.key, label: scope.label, icon: 'mdiPackageVariantClosed' as const, children: childrenOf(scope) }]
    : childrenOf(scope))
}
