/** 把文本块排成行：绘制和“文字放不放得下”的检查用同一份结果。 */
import { formatProjectIconPath } from '../../../shared/rich-text/projectIconReference'
import { iconSize } from '../../../shared/model/iconGeometry'
import { resolveCardResource, type CardRenderResourceContext } from '../cardRenderResources'
import { evaluateRenderLength } from '../geometry'
import { parseCardMarkup } from '../markup'
import type { RenderReadyTextBlock } from '../render.types'
import { layoutTextBlock, type PositionedIconRun, type TextLayoutResult, type TextMeasurePort } from '../text-layout'
import { resolveBlockFontFamily } from './paintStyle'

export function formatMarkupIconReference(icon: PositionedIconRun['icon']): string {
  const packageKey = icon.scope === 'host'
    ? ''
    : icon.pkg
      ? (icon.version ? `${icon.pkg}@${icon.version}` : icon.pkg)
      : null
  return formatProjectIconPath({
    packageKey,
    seriesKey: icon.key.includes('/') ? icon.key.split('/')[0]! : '',
    iconKey: icon.key.includes('/') ? icon.key.split('/')[1]! : icon.key,
  })
}

export function layoutBlockText(
  block: RenderReadyTextBlock,
  width: number,
  height: number,
  rawMeasurer: TextMeasurePort,
  resourceContext?: CardRenderResourceContext,
): TextLayoutResult {
  const baseSize = evaluateRenderLength(block.fontSize, height, 3.5)
  const baseFontFamily = resolveBlockFontFamily(block.fontFamily, block.id, 'fontFamily', resourceContext)
  const measurer: TextMeasurePort = {
    measureText(text, fontSpec) {
      const fontFamily = fontSpec.fontFamily === baseFontFamily
        ? baseFontFamily
        : resolveBlockFontFamily(fontSpec.fontFamily, block.id, 'content', resourceContext)
      return rawMeasurer.measureText(text, { ...fontSpec, fontFamily })
    },
    resolveIconAspectRatio(icon) {
      if (!resourceContext) return 1
      const res = resolveCardResource({
        value: formatMarkupIconReference(icon),
        expect: 'asset',
        blockId: block.id,
        fieldKey: 'content',
      }, resourceContext)
      if (res.kind !== 'icon') return 1
      const dims = iconSize(res.entry, resourceContext.resolveIconDimensions?.(res.entry))
      return dims && dims.width > 0 && dims.height > 0 ? dims.width / dims.height : 1
    },
  }
  return layoutTextBlock({
    document: parseCardMarkup(block.content).document,
    boxWidth: width,
    boxHeight: height,
    baseFontFamily,
    baseFontSize: baseSize,
    baseFontWeight: block.fontWeight ?? 'normal',
    baseColor: block.color || '#000000',
    textAlign: block.textAlign ?? 'start',
    verticalAlign: block.verticalAlign ?? 'top',
    lineHeight: evaluateRenderLength(block.lineHeight, baseSize, baseSize * 1.2),
    writingMode: block.writingMode ?? 'horizontal-tb',
  }, measurer)
}
