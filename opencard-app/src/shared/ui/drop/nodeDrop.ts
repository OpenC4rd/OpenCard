/**
 * 树里的节点拖出那棵树以后还能放到哪：画布这类落点在这里登记，拖到它上面时由它说能不能放、会发生什么。
 * 这里只负责按指针位置找到落点，不解释节点是什么。
 */
import type { OcNodeDropPlan, OcNodeDropRefusal, OcNodeKey } from '../node/node.types'

export interface NodeDropZone {
  /** 指针下的元素落在这个区域里。 */
  contains: (element: Element) => boolean
  /** 指针在区域里移动；null 表示这里不收这些节点。 */
  onHover: (keys: readonly OcNodeKey[], point: { x: number; y: number }) => OcNodeDropPlan | OcNodeDropRefusal | null
  /** 在最近一次 `onHover` 说能放的地方松手。 */
  onDrop: () => void
  /** 指针离开、取消或放下之后，用来收掉提示。 */
  onExit: () => void
}

const zones = new Set<NodeDropZone>()

/** 返回的函数用来注销。 */
export function registerNodeDropZone(zone: NodeDropZone): () => void {
  zones.add(zone)
  return () => { zones.delete(zone) }
}

export function nodeDropZoneAt(x: number, y: number): NodeDropZone | null {
  const element = document.elementFromPoint(x, y)
  return (element && [...zones].reverse().find(zone => zone.contains(element))) || null
}
