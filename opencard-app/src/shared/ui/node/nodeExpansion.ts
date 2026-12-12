/** 选中节点后应该展开哪些上级。 */
import type { OcNodeKey } from './node.types'

type ParentLookup = ReadonlyMap<OcNodeKey, OcNodeKey>

/** 从近到远的所有上级，不含自己；遇到环就停。 */
function ancestorsOf(key: OcNodeKey, parents: ParentLookup): OcNodeKey[] {
  const ancestors: OcNodeKey[] = []
  const visited = new Set<OcNodeKey>([key])
  for (let parent = parents.get(key); parent && !visited.has(parent); parent = parents.get(parent)) {
    ancestors.push(parent)
    visited.add(parent)
  }
  return ancestors
}

/** 返回新的展开列表；与现在一致时返回 null。`expand-exclusive` 只留选中项的上级和它下面已展开的。 */
export function resolveSelectionExpansion(options: {
  mode: 'expand' | 'expand-exclusive'
  selectedKeys: readonly OcNodeKey[]
  expandedKeys: readonly OcNodeKey[]
  parents: ParentLookup
}): OcNodeKey[] | null {
  const { mode, selectedKeys, expandedKeys, parents } = options
  const ancestors = selectedKeys.flatMap(key => ancestorsOf(key, parents))
  const selected = new Set(selectedKeys)
  const next = mode === 'expand-exclusive'
    ? [...new Set([...ancestors, ...expandedKeys.filter(key => [key, ...ancestorsOf(key, parents)].some(item => selected.has(item)))])]
    : [...new Set([...expandedKeys, ...ancestors])]
  return next.length === expandedKeys.length && next.every((key, index) => key === expandedKeys[index]) ? null : next
}
