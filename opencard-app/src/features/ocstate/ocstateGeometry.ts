/** 桌上每个实物和槽位在桌面坐标（毫米，原点是根的左上角）里的位置，以及指针下面是什么。 */
import type { OcstateSceneNode, OcstateSceneSlot } from '../../entities/ocstate/ocstateScene'
import { clamp } from '../../shared/model/number'
import {
  identityMatrix,
  invertMatrix,
  multiplyMatrix,
  rotationMatrix,
  transformPoint,
  translationMatrix,
  type Matrix2D,
  type Point2D,
} from '../card-rendering/geometry/matrix2d'

export interface PlacedSlot {
  owner: string
  slot: OcstateSceneSlot
  /** 自己的局部坐标（左上角为原点）→ 桌面坐标；实物的同理。 */
  matrix: Matrix2D
}

export interface PlacedNode {
  node: OcstateSceneNode
  matrix: Matrix2D
  /** 所在的槽位；根没有。 */
  parent: PlacedSlot | null
}

/** `nodes` 按从下到上的绘制顺序排列。 */
export interface PlacedTable {
  root: OcstateSceneNode
  nodes: ReadonlyMap<string, PlacedNode>
  slots: ReadonlyMap<string, PlacedSlot>
}

/** 同样大小的才会叠成一摞、一起洗。 */
export const sameSize = (left: OcstateSceneNode, right: OcstateSceneNode): boolean =>
  Math.abs(left.w - right.w) < 0.5 && Math.abs(left.h - right.h) < 0.5

const NOTHING: ReadonlySet<string> = new Set()

/** 坐标精确到 0.1 毫米。 */
export const tenth = (value: number): number => Math.round(value * 10) / 10
/**
 * 一起放进自由摆放的槽位时，每个的中心都留在里面：露在外面的看着像在别处，其实还归这个槽位，别人看不见的槽位尤其不能弄错。
 * 整组一起挪进来，放不下就挤一挤；`pinned` 是已经对准了一摞，只收住超出去的。
 */
export function keepInside(centers: readonly number[], size: number, pinned = false): number[] {
  const [low, high] = [Math.min(...centers), Math.max(...centers)]
  const isTight = !pinned && high - low > size
  const shift = pinned ? 0 : clamp(0, -low, size - high)
  // 没变的原样返回：成摞看的是坐标完全相等
  return centers.map((center) => {
    const inside = isTight ? (center - low) / (high - low) * size : clamp(center + shift, 0, size)
    return inside === center ? center : tenth(inside)
  })
}
export const slotKey = (owner: string, slot: string): string => `${owner}/${slot}`
/** 矩阵里的旋转角度。 */
export const angleOf = ([a, b]: Matrix2D): number => Math.atan2(b, a) * 180 / Math.PI
export const cssMatrix = (matrix: Matrix2D): string => `matrix(${matrix.join(', ')})`

/** 绕自己的中心旋转，和 NodeView 画的一致。 */
export function nodeMatrix(parent: Matrix2D, { x, y, w, h, rotation }: OcstateSceneNode): Matrix2D {
  const turned = multiplyMatrix(translationMatrix(x + w / 2, y + h / 2), rotationMatrix(rotation))
  return multiplyMatrix(parent, multiplyMatrix(turned, translationMatrix(-w / 2, -h / 2)))
}

export function placeScene(root: OcstateSceneNode): PlacedTable {
  const nodes = new Map<string, PlacedNode>()
  const slots = new Map<string, PlacedSlot>()
  const visit = (node: OcstateSceneNode, parent: PlacedSlot | null): void => {
    const matrix = nodeMatrix(parent?.matrix ?? identityMatrix(), node)
    nodes.set(node.id, { node, matrix, parent })
    for (const slot of node.slots) {
      const placed = { owner: node.id, slot, matrix: multiplyMatrix(matrix, translationMatrix(slot.x, slot.y)) }
      slots.set(slotKey(node.id, slot.name), placed)
      for (const child of slot.children) visit(child, placed)
    }
  }
  visit(root, null)
  return { root, nodes, slots }
}

function covers(matrix: Matrix2D, { w, h }: { w: number; h: number }, point: Point2D): boolean {
  const { x, y } = transformPoint(invertMatrix(matrix), point)
  return x >= 0 && y >= 0 && x <= w && y <= h
}

/** 实物里装着的东西，从上到下。 */
function* contents(node: OcstateSceneNode, skip: ReadonlySet<string>): Generator<[OcstateSceneNode, OcstateSceneSlot]> {
  for (const slot of [...node.slots].reverse()) {
    for (const child of [...slot.children].reverse()) if (!skip.has(child.id)) yield [child, slot]
  }
}

/** 指针下最上层的实物。 */
export function entityAt(table: PlacedTable, point: Point2D): string | null {
  const visit = (node: OcstateSceneNode): string | null => {
    for (const [child] of contents(node, NOTHING)) {
      const hit = visit(child)
      if (hit) return hit
    }
    return covers(table.nodes.get(node.id)!.matrix, node, point) ? node.id : null
  }
  return visit(table.root)
}

/** 两个对角点之间整个框住的实物；框住了容器，里面的就跟着它，不另外算。桌子本身不算。 */
export function entitiesWithin(table: PlacedTable, from: Point2D, to: Point2D): string[] {
  const [left, right] = [Math.min(from.x, to.x), Math.max(from.x, to.x)]
  const [top, bottom] = [Math.min(from.y, to.y), Math.max(from.y, to.y)]
  const isInside = ({ id, w, h }: OcstateSceneNode): boolean => [[0, 0], [w, 0], [w, h], [0, h]].every(([cornerX, cornerY]) => {
    const { x, y } = transformPoint(table.nodes.get(id)!.matrix, { x: cornerX, y: cornerY })
    return x >= left && x <= right && y >= top && y <= bottom
  })
  const visit = (node: OcstateSceneNode): string[] =>
    node.slots.flatMap(slot => slot.children.flatMap(child => (isInside(child) ? [child.id] : visit(child))))
  return visit(table.root)
}

/**
 * 在指针下松手该放进哪个槽位；`skip` 是正被拖着的，当作不在桌上。
 * 正指着一个东西露出的槽位就放进去；指着它的其他地方，就和它放在同一个槽位；什么都没指着时取面积最小的槽位。
 */
export function slotAt(table: PlacedTable, point: Point2D, skip: ReadonlySet<string>): PlacedSlot | null {
  const visit = (node: OcstateSceneNode): PlacedSlot | null => {
    for (const [child, slot] of contents(node, skip)) {
      const deeper = visit(child)
      if (deeper) return deeper
      if (covers(table.nodes.get(child.id)!.matrix, child, point)) return table.slots.get(slotKey(node.id, slot.name))!
    }
    return node.slots
      .map(slot => table.slots.get(slotKey(node.id, slot.name))!)
      .filter(({ slot, matrix }) => covers(matrix, slot, point))
      .sort((left, right) => left.slot.w * left.slot.h - right.slot.w * right.slot.h)[0] ?? null
  }
  return visit(table.root)
}

/** 和它叠在同一摞里的所有实物（含自己），从下到上。 */
export function pileOf(table: PlacedTable, id: string): string[] {
  const placed = table.nodes.get(id)
  if (!placed?.parent) return [id]
  const { cx, cy } = placed.node
  return placed.parent.slot.children.filter(child => child.cx === cx && child.cy === cy).map(child => child.id)
}
