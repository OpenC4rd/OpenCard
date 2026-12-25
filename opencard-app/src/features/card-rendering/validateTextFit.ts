/** 找出放不下的文字，和伸到卡牌外面的文字；选了缩小的，缩到底还放不下才算。 */
import type { CardRenderResourceContext } from './cardRenderResources'
import { createCardPipelineIssue, type CardPipelineIssue } from './cardPipelineIssue'
import { transformPoint, type CardSceneGraph, type SceneNodeLayout } from './geometry'
import { hasLineOutside, layoutBlockText } from './painter/layoutBlockText'
import { layoutCardScene } from './painter/layoutCardScene'
import { joinBlockPath } from './renderBlockPath'
import type { RenderReadyCardDocument } from './render.types'
import { createCanvasTextMeasurer, type TextLayoutResult, type TextMeasurePort } from './text-layout'

/** 有字伸到卡牌或裁切它的容器外面。字体上下的留白和边上一点点不算，看不出来。 */
function isCutOff({ runs }: TextLayoutResult, node: SceneNodeLayout, scene: CardSceneGraph): boolean {
  const corners = runs.flatMap(({ x, y, width, height, style }) => {
    const slack = Math.min(style.fontSize * 0.3, width / 2, height / 2)
    return [x + slack, x + width - slack].flatMap(px => [y + slack, y + height - slack].map(py => (
      transformPoint(node.worldMatrix, { x: px, y: py }))))
  })
  const outside = (points: typeof corners, { width, height }: { width: number; height: number }) => (
    points.some(({ x, y }) => x < 0 || y < 0 || x > width || y > height))
  if (outside(corners, scene)) return true
  for (let parent = scene.nodeMap.get(node.parentId ?? ''); parent; parent = scene.nodeMap.get(parent.parentId ?? '')) {
    const inverse = parent.inverseWorldMatrix
    if (parent.clip && outside(corners.map(point => transformPoint(inverse, point)), parent.localRect)) return true
  }
  return false
}

export function validateTextFit(
  document: RenderReadyCardDocument,
  instanceId: string | null,
  resources?: CardRenderResourceContext,
  measurer: TextMeasurePort = createCanvasTextMeasurer(),
): CardPipelineIssue[] {
  const issues: CardPipelineIssue[] = []
  for (const faceKey of ['front', 'back'] as const) {
    const scene = layoutCardScene(document.faces[faceKey], { resourceContext: resources, measurer })
    const { nodeMap } = scene
    const pathOf = (id: string | null): string => {
      const node = id === null ? undefined : nodeMap.get(id)
      return node ? joinBlockPath(pathOf(node.parentId), node.block.name) : ''
    }
    for (const node of nodeMap.values()) {
      const { id, block, localRect: { width, height }, visible } = node
      if (block.type !== 'text-block' || !visible || !block.content) continue
      const layout = layoutBlockText(block, width, height, measurer, resources)
      const overflows = hasLineOutside(layout, block, width, height)
      if (!overflows && !isCutOff(layout, node, scene)) continue
      const blockPath = pathOf(id)
      issues.push(createCardPipelineIssue({
        type: overflows ? 'card-designer.rich-text.overflow' : 'card-designer.rich-text.cut-off',
        location: {
          documentId: document.id,
          instanceId,
          faceKey,
          owner: { kind: 'block', id: block.id },
          blockId: block.id,
          ...(blockPath ? { blockPath } : {}),
          fieldKey: 'content',
        },
      }))
    }
  }
  return issues
}
