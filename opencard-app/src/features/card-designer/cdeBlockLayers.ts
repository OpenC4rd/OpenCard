/** 块在同一个父容器里的前后层级：先比 zIndex，一样时列表里靠后的在上面，和渲染的顺序一致。 */
import { getBlockProperty, setBlockProperty } from '../../entities/card/model'
import type { BlockContainer } from '../../entities/card/tree'

/** 往上（1）或往下（-1）紧挨着的那个块的 id。流式容器按列表顺序排版，前后不归这里管。 */
export function findAdjacentLayer(container: BlockContainer, blockId: string, step: 1 | -1): string | null {
  if (container.type === 'flow-container-block') return null
  const layers = container.children
    .map(({ block }, order) => ({ id: block.id, order, zIndex: Number(rawZIndex(block)) || 0, block }))
    .filter(({ id, block }) => id === blockId || getBlockProperty<string>(block, 'visible') !== 'false')
    .sort((left, right) => left.zIndex - right.zIndex || left.order - right.order)
  const index = layers.findIndex(layer => layer.id === blockId)
  return index < 0 ? null : layers[index + step]?.id ?? null
}

/** 越过紧挨着的那个块：排到它旁边，zIndex 不同时改成和它一样，别的块都不动。 */
export function moveBlockLayer(container: BlockContainer, blockId: string, step: 1 | -1): boolean {
  const neighborId = findAdjacentLayer(container, blockId, step)
  if (!neighborId || container.type === 'flow-container-block') return false
  const child = container.children.find(candidate => candidate.block.id === blockId)
  const neighbor = container.children.find(candidate => candidate.block.id === neighborId)
  if (!child || !neighbor) return false
  if (rawZIndex(child.block) !== rawZIndex(neighbor.block)) setBlockProperty(child.block, 'zIndex', rawZIndex(neighbor.block))
  const rest: typeof container.children = container.children.filter(candidate => candidate !== child)
  rest.splice(rest.indexOf(neighbor) + Number(step === 1), 0, child)
  container.children = rest
  return true
}

function rawZIndex(block: BlockContainer['children'][number]['block']): string {
  return getBlockProperty<string>(block, 'zIndex') ?? '0'
}
