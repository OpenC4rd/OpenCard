/** 找出放不下的文字：有一行的基线已经落在文本框外面。行距和字体留白略微超出不算，那通常看不出来。 */
import type { CardRenderResourceContext } from './cardRenderResources'
import { createCardPipelineIssue, type CardPipelineIssue } from './cardPipelineIssue'
import { computeSceneLayout } from './geometry'
import { layoutBlockText } from './painter/layoutBlockText'
import { joinBlockPath } from './renderBlockPath'
import type { RenderReadyCardDocument } from './render.types'
import { createCanvasTextMeasurer, type TextLayoutResult, type TextMeasurePort } from './text-layout'

export function validateTextFit(
  document: RenderReadyCardDocument,
  instanceId: string | null,
  resources?: CardRenderResourceContext,
  measurer: TextMeasurePort = createCanvasTextMeasurer(),
): CardPipelineIssue[] {
  const issues: CardPipelineIssue[] = []
  for (const faceKey of ['front', 'back'] as const) {
    const { nodeMap } = computeSceneLayout(document.faces[faceKey])
    const pathOf = (id: string | null): string => {
      const node = id === null ? undefined : nodeMap.get(id)
      return node ? joinBlockPath(pathOf(node.parentId), node.block.name) : ''
    }
    for (const { id, block, localRect: { width, height }, visible } of nodeMap.values()) {
      if (block.type !== 'text-block' || !visible || !block.content) continue
      const { lines } = layoutBlockText(block, width, height, measurer, resources)
      // 竖排时 baselineY 是这一列的中轴 x；横排要扣掉字上方的半行距，它会把单行大字的基线推出框外
      const horizontal = (block.writingMode ?? 'horizontal-tb') === 'horizontal-tb'
      const isOutside = ({ runs, baselineY, height: lineHeight }: TextLayoutResult['lines'][number]) => {
        if (runs.length === 0) return false
        const leading = horizontal ? Math.max(0, lineHeight - Math.max(...runs.map(run => run.height))) / 2 : 0
        return baselineY < 0 || baselineY - leading > (horizontal ? height : width)
      }
      if (!lines.some(isOutside)) continue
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
