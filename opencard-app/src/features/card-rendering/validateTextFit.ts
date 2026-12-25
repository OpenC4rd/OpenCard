/** 找出放不下的文字；选了缩小的，缩到底还放不下才算。 */
import type { CardRenderResourceContext } from './cardRenderResources'
import { createCardPipelineIssue, type CardPipelineIssue } from './cardPipelineIssue'
import { hasLineOutside, layoutBlockText } from './painter/layoutBlockText'
import { layoutCardScene } from './painter/layoutCardScene'
import { joinBlockPath } from './renderBlockPath'
import type { RenderReadyCardDocument } from './render.types'
import { createCanvasTextMeasurer, type TextMeasurePort } from './text-layout'

export function validateTextFit(
  document: RenderReadyCardDocument,
  instanceId: string | null,
  resources?: CardRenderResourceContext,
  measurer: TextMeasurePort = createCanvasTextMeasurer(),
): CardPipelineIssue[] {
  const issues: CardPipelineIssue[] = []
  for (const faceKey of ['front', 'back'] as const) {
    const { nodeMap } = layoutCardScene(document.faces[faceKey], { resourceContext: resources, measurer })
    const pathOf = (id: string | null): string => {
      const node = id === null ? undefined : nodeMap.get(id)
      return node ? joinBlockPath(pathOf(node.parentId), node.block.name) : ''
    }
    for (const { id, block, localRect: { width, height }, visible } of nodeMap.values()) {
      if (block.type !== 'text-block' || !visible || !block.content) continue
      if (!hasLineOutside(layoutBlockText(block, width, height, measurer, resources), block, width, height)) continue
      const blockPath = pathOf(id)
      issues.push(createCardPipelineIssue({
        type: 'card-designer.rich-text.overflow',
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
