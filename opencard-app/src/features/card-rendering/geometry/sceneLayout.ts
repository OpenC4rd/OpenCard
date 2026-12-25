import type { AnchorPosition } from '../../../entities/card/model'
import type {
  RenderReadyCardBlock,
  RenderReadyCardFace,
  RenderReadyFlowContainerBlock,
  RenderReadySimpleContainerBlock,
} from '../render.types'
import { anchorFractions, offsetToPosition } from './anchor'
import { evaluateRenderLength } from './lengthMath'
import {
  invertMatrix,
  multiplyMatrix,
  rotationMatrix,
  scaleMatrix,
  transformPoint,
  translationMatrix,
  identityMatrix,
  type Matrix2D,
  type Point2D,
  type Rect2D,
} from './matrix2d'

export type SceneNodeLayout = {
  id: string
  block: RenderReadyCardBlock
  parentId: string | null
  localRect: Rect2D
  localMatrix: Matrix2D
  worldMatrix: Matrix2D
  inverseWorldMatrix: Matrix2D
  parentWorldMatrix: Matrix2D
  inverseParentWorldMatrix: Matrix2D
  obbCorners: readonly [Point2D, Point2D, Point2D, Point2D] // lt, rt, rb, lb
  worldAabb: Rect2D
  /** 变换中心（父容器局部坐标）：旋转与缩放的不动点，由 rect、translate 与 transformAnchor 决定。 */
  transformCenter: Point2D
  /** 块自身 x 轴在世界坐标下的方向角（度，屏幕顺时针为正），已含祖先旋转。 */
  worldRotationDeg: number
  clip: boolean
  zIndex: number
  visible: boolean
  children: readonly SceneNodeLayout[]
}

export type CardSceneGraph = {
  face: RenderReadyCardFace
  width: number
  height: number
  rootNodes: readonly SceneNodeLayout[]
  nodeMap: ReadonlyMap<string, SceneNodeLayout>
  paintOrderNodes: readonly SceneNodeLayout[]
}

type Size = { width: number; height: number }
/** 子项的百分比按 `basis` 算：没填的那一边还不知道多大，用上级的，量的时候和摆的时候才一致。 */
type Sized = { size: Size; basis: Size }
type Placed = { block: RenderReadyCardBlock; rect: Rect2D; basis: Size }
/** 块的内容有多大：`known` 是已经定下的一边，`available` 是最多能用多大；没有内容大小就返回 undefined。 */
export type MeasureContent = (block: RenderReadyCardBlock, known: Partial<Size>, available: Size) => Size | undefined
type ParentFrame = { id: string | null; world: Matrix2D; visible: boolean; size: Size; hiddenIds?: ReadonlySet<string> }

/** 节点所在父容器的内容尺寸；缩放手柄需要它把局部位置换回锚点偏移。 */
const parentSizeByNode = new WeakMap<SceneNodeLayout, Size>()

export function getParentSize(node: SceneNodeLayout): Size {
  return parentSizeByNode.get(node) ?? { width: 0, height: 0 }
}

/**
 * 块局部矩阵（父容器局部坐标系）：
 * `T(rect + translate) * T(origin) * R * S * T(-origin)`，origin 由 transformAnchor 在 rect 尺寸内取得。
 */
export function composeBlockLocalMatrix(
  rect: Rect2D,
  anchor: AnchorPosition,
  translateX: number,
  translateY: number,
  rotationDeg: number,
  scaleX: number,
  scaleY: number,
): Matrix2D {
  const { fx, fy } = anchorFractions(anchor)
  const ox = rect.width * fx
  const oy = rect.height * fy
  let m = translationMatrix(rect.x + translateX, rect.y + translateY)
  m = multiplyMatrix(m, translationMatrix(ox, oy))
  m = multiplyMatrix(m, rotationMatrix(rotationDeg))
  m = multiplyMatrix(m, scaleMatrix(scaleX, scaleY))
  return multiplyMatrix(m, translationMatrix(-ox, -oy))
}

export function resolveBlockTranslation(block: RenderReadyCardBlock, width: number, height: number): Point2D {
  return {
    x: evaluateRenderLength(block.translateX, width),
    y: evaluateRenderLength(block.translateY, height),
  }
}

const containerOf = (block: RenderReadyCardBlock) => (block.type === 'custom-block' ? block.content : block)
const isVerticalFlow = ({ direction }: RenderReadyFlowContainerBlock) => direction === 'tb' || direction === 'bt'
/** 主轴、另一轴。 */
const flowAxes = (flow: RenderReadyFlowContainerBlock) => (
  isVerticalFlow(flow) ? ['height', 'width'] as const : ['width', 'height'] as const
)

/** 宽、高没填就按内容量；`stretch` 是流式容器替子项定下的那一边。形状、槽位这些没有内容大小的填满上级。 */
function sizeBlock(block: RenderReadyCardBlock, parent: Size, measure?: MeasureContent, stretch: Partial<Size> = {}): Sized {
  const known: Partial<Size> = {
    width: stretch.width ?? (block.width ? evaluateRenderLength(block.width, parent.width) : undefined),
    height: stretch.height ?? (block.height ? evaluateRenderLength(block.height, parent.height) : undefined),
  }
  const basis = { width: known.width ?? parent.width, height: known.height ?? parent.height }
  if (known.width !== undefined && known.height !== undefined) return { size: basis, basis }
  const container = containerOf(block)
  const content = container.type === 'flow-container-block'
    ? measureFlow(container, known, basis, measure)
    : measure?.(block, known, basis)
  return { size: { width: known.width ?? content?.width ?? basis.width, height: known.height ?? content?.height ?? basis.height }, basis }
}

/**
 * 没填主轴尺寸的子项共用其余子项剩下的空间：放得下就各按内容，放不下就平分，不够一份的只占自己那点。
 * 竖排容器里的文字给多少高度都不会变矮，这种按原样占着，剩下的再分。
 */
function sizeFlowChildren(container: RenderReadyFlowContainerBlock, cross: number | undefined, basis: Size, measure?: MeasureContent) {
  const [mainKey, crossKey] = flowAxes(container)
  const items = container.children
    .map((child, order) => ({ child, order }))
    .sort((a, b) => a.child.location.index - b.child.location.index || a.order - b.order)
    .map(({ child: { block, location } }) => {
      const stretch = location.align === 'justify' && cross !== undefined ? { [crossKey]: cross } : {}
      const fit = (main: number) => sizeBlock(block, { ...basis, [mainKey]: main }, measure, stretch)
      return { block, location, fit, ...fit(basis[mainKey]) }
    })
  const shown = items.filter(({ block }) => block.visible)
  let space = basis[mainKey] - evaluateRenderLength(container.gap, basis[mainKey]) * Math.max(0, shown.length - 1)
  let flexible = shown.filter(({ block }) => !block[mainKey])
  for (const item of shown) if (!flexible.includes(item)) space -= item.size[mainKey]
  while (flexible.length > 0) {
    const share = Math.max(0, space / flexible.length)
    let settled = flexible.filter(({ size }) => size[mainKey] <= share + 1e-6)
    if (settled.length === 0) {
      for (const item of flexible) Object.assign(item, item.fit(share))
      settled = flexible.filter(({ size }) => size[mainKey] > share + 1e-6)
      if (settled.length === 0) break
    }
    for (const item of settled) space -= item.size[mainKey]
    flexible = flexible.filter(item => !settled.includes(item))
  }
  return items
}

/** 流式容器的内容：主轴是各项加间距，另一轴取最大的一项。 */
function measureFlow(container: RenderReadyFlowContainerBlock, known: Partial<Size>, basis: Size, measure?: MeasureContent): Size {
  const [mainKey, crossKey] = flowAxes(container)
  const sizes = (cross?: number) => sizeFlowChildren(container, cross, basis, measure)
    .filter(({ block }) => block.visible).map(({ size }) => size)
  const cross = known[crossKey] ?? Math.max(0, ...sizes().map(size => size[crossKey]))
  const spans = known[mainKey] === undefined ? sizes(cross).map(size => size[mainKey]) : []
  const main = known[mainKey]
    ?? spans.reduce((sum, span) => sum + span, 0) + evaluateRenderLength(container.gap, basis[mainKey]) * Math.max(0, spans.length - 1)
  return { [mainKey]: main, [crossKey]: cross } as Size
}

function placeSimpleChildren(
  container: RenderReadySimpleContainerBlock | RenderReadyCardFace, parent: Size, measure?: MeasureContent,
): Placed[] {
  return container.children.map(({ block, location }) => {
    const { size, basis } = sizeBlock(block, parent, measure)
    const { fx, fy } = anchorFractions(location.anchor)
    const ox = evaluateRenderLength(location.x, parent.width)
    const oy = evaluateRenderLength(location.y, parent.height)
    return {
      block,
      basis,
      rect: {
        x: offsetToPosition(fx, ox, size.width, parent.width),
        y: offsetToPosition(fy, oy, size.height, parent.height),
        ...size,
      },
    }
  })
}

function placeFlowChildren(container: RenderReadyFlowContainerBlock, parent: Size, parentBasis: Size, measure?: MeasureContent): Placed[] {
  const vertical = isVerticalFlow(container)
  const reversed = container.direction === 'rl' || container.direction === 'bt'
  const mainSpan = vertical ? parent.height : parent.width
  const crossSpan = vertical ? parent.width : parent.height
  const gap = evaluateRenderLength(container.gap, vertical ? parentBasis.height : parentBasis.width)

  let cursor = reversed ? mainSpan : 0
  return sizeFlowChildren(container, crossSpan, parentBasis, measure).map(({ block, location, size, basis }) => {
    if (!block.visible) return { block, basis, rect: { x: 0, y: 0, ...size } }
    const main = vertical ? size.height : size.width
    const cross = vertical ? size.width : size.height
    const mainPos = reversed ? cursor - main : cursor
    cursor = reversed ? mainPos - gap : cursor + main + gap
    const crossPos =
      location.align === 'center' ? (crossSpan - cross) / 2 : location.align === 'end' ? crossSpan - cross : 0
    return { block, basis, rect: vertical ? { x: crossPos, y: mainPos, ...size } : { x: mainPos, y: crossPos, ...size } }
  })
}

/** 自定义块就是它内容的那个容器：外观已经由块自己画了，只摆里面的子项，不再套一层。 */
function placeChildren(block: RenderReadyCardBlock, size: Size, basis: Size, measure?: MeasureContent): Placed[] {
  const container = containerOf(block)
  if (container.type === 'simple-container-block') return placeSimpleChildren(container, size, measure)
  if (container.type === 'flow-container-block') return placeFlowChildren(container, size, basis, measure)
  return []
}

function buildNode(
  { block, rect, basis }: Placed,
  parent: ParentFrame,
  nodeMap: Map<string, SceneNodeLayout>,
  measure?: MeasureContent,
): SceneNodeLayout {
  const translation = resolveBlockTranslation(block, rect.width, rect.height)
  const localMatrix = composeBlockLocalMatrix(
    rect,
    block.transformAnchor,
    translation.x,
    translation.y,
    block.rotation,
    block.scaleX,
    block.scaleY,
  )
  const worldMatrix = multiplyMatrix(parent.world, localMatrix)
  const visible = parent.visible && block.visible && !parent.hiddenIds?.has(block.id)
  const size = { width: rect.width, height: rect.height }
  const frame: ParentFrame = { id: block.id, world: worldMatrix, visible, size, hiddenIds: parent.hiddenIds }
  const children = placeChildren(block, size, basis, measure).map((placed) => buildNode(placed, frame, nodeMap, measure))

  const corners = [
    transformPoint(worldMatrix, { x: 0, y: 0 }),
    transformPoint(worldMatrix, { x: size.width, y: 0 }),
    transformPoint(worldMatrix, { x: size.width, y: size.height }),
    transformPoint(worldMatrix, { x: 0, y: size.height }),
  ] as const
  const xs = corners.map((p) => p.x)
  const ys = corners.map((p) => p.y)
  const minX = Math.min(...xs)
  const minY = Math.min(...ys)
  const { fx, fy } = anchorFractions(block.transformAnchor)
  const container = containerOf(block)

  const node: SceneNodeLayout = {
    id: block.id,
    block,
    parentId: parent.id,
    localRect: rect,
    localMatrix,
    worldMatrix,
    inverseWorldMatrix: invertMatrix(worldMatrix),
    parentWorldMatrix: parent.world,
    inverseParentWorldMatrix: invertMatrix(parent.world),
    obbCorners: corners,
    worldAabb: { x: minX, y: minY, width: Math.max(...xs) - minX, height: Math.max(...ys) - minY },
    transformCenter: {
      x: rect.x + translation.x + size.width * fx,
      y: rect.y + translation.y + size.height * fy,
    },
    worldRotationDeg: (Math.atan2(worldMatrix[1], worldMatrix[0]) * 180) / Math.PI,
    clip: 'clip' in container && container.clip === true,
    zIndex: block.zIndex,
    visible,
    children,
  }
  parentSizeByNode.set(node, parent.size)
  nodeMap.set(node.id, node)
  return node
}

/** 先序展开：父先于子；同级按 zIndex 升序（相等保持布局顺序），仅含可见节点。 */
function collectPaintOrder(nodes: readonly SceneNodeLayout[], out: SceneNodeLayout[]) {
  const sorted = nodes.map((node, order) => ({ node, order })).sort((a, b) => a.node.zIndex - b.node.zIndex || a.order - b.order)
  for (const { node } of sorted) {
    if (!node.visible) continue
    out.push(node)
    collectPaintOrder(node.children, out)
  }
}

/** 纯几何。画面上用的布局走 `painter/layoutCardScene`，它知道文字和图片有多大。 */
export function computeSceneLayout(face: RenderReadyCardFace, measure?: MeasureContent): CardSceneGraph {
  const size = { width: face.width, height: face.height }
  const nodeMap = new Map<string, SceneNodeLayout>()
  const root: ParentFrame = { id: null, world: identityMatrix(), visible: true, size, hiddenIds: face.hiddenBlockIds }
  const rootNodes = placeSimpleChildren(face, size, measure).map((placed) => buildNode(placed, root, nodeMap, measure))
  const paintOrderNodes: SceneNodeLayout[] = []
  collectPaintOrder(rootNodes, paintOrderNodes)
  return { face, width: face.width, height: face.height, rootNodes, nodeMap, paintOrderNodes }
}
