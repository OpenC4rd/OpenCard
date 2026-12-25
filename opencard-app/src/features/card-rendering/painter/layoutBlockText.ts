/** 把文本块排成行：绘制和“文字放不放得下”的检查用同一份结果。 */
import { formatProjectIconPath } from '../../../shared/rich-text/projectIconReference'
import { iconSize } from '../../../shared/model/iconGeometry'
import { resolveCardResource, type CardRenderResourceContext } from '../cardRenderResources'
import { evaluateRenderLength } from '../geometry'
import { parseCardMarkup } from '../markup'
import type { RenderReadyTextBlock } from '../render.types'
import {
  layoutTextBlock, type PositionedIconRun, type PositionedTextRun, type TextLayoutResult, type TextMeasurePort,
} from '../text-layout'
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

const isHorizontal = (block: RenderReadyTextBlock) => (block.writingMode ?? 'horizontal-tb') === 'horizontal-tb'

/** 有一行的基线落在文本框外面。行距和字体留白略微超出不算，那通常看不出来。 */
export function hasLineOutside(
  { lines }: TextLayoutResult, block: RenderReadyTextBlock, width: number, height: number,
): boolean {
  // 竖排时 baselineY 是这一列的中轴 x；横排要扣掉字上方的半行距，它会把单行大字的基线推出框外
  const horizontal = isHorizontal(block)
  return lines.some(({ runs, baselineY, height: lineHeight }) => {
    if (runs.length === 0) return false
    const leading = horizontal ? Math.max(0, lineHeight - Math.max(...runs.map(run => run.height))) / 2 : 0
    return baselineY < 0 || baselineY - leading > (horizontal ? height : width)
  })
}

/** 多行时每行的字都要整个在框里；单行只看基线，免得大字标题被无故缩小。 */
function fitsInside(layout: TextLayoutResult, block: RenderReadyTextBlock, width: number, height: number): boolean {
  if (hasLineOutside(layout, block, width, height)) return false
  if (layout.lines.length < 2) return true
  const [start, size, limit] = isHorizontal(block) ? ['y', 'height', height] as const : ['x', 'width', width] as const
  return layout.runs.every(run => run[start] >= -1e-6 && run[start] + run[size] <= limit + 1e-6)
}

function scaleLayout(layout: TextLayoutResult, scale: number): TextLayoutResult {
  if (scale === 1) return layout
  const { lines, contentWidth, contentHeight } = layout
  const scaleBox = <T extends { x: number; y: number; width: number; height: number }>(box: T): T => (
    { ...box, x: box.x * scale, y: box.y * scale, width: box.width * scale, height: box.height * scale }
  )
  const scaleRun = (run: PositionedTextRun): PositionedTextRun => {
    const { style } = run
    const scaled = scaleBox({
      ...run,
      style: {
        ...style,
        fontSize: style.fontSize * scale,
        letterSpacing: style.letterSpacing * scale,
        strokeWidth: style.strokeWidth * scale,
        shadowOffsetX: style.shadowOffsetX * scale,
        shadowOffsetY: style.shadowOffsetY * scale,
        shadowBlur: style.shadowBlur * scale,
      },
    })
    return scaled.kind === 'glyph' ? { ...scaled, baselineY: scaled.baselineY * scale } : scaled
  }
  const scaledLines = lines.map(line => ({ ...scaleBox(line), baselineY: line.baselineY * scale, runs: line.runs.map(scaleRun) }))
  return {
    lines: scaledLines,
    runs: scaledLines.flatMap(line => line.runs),
    contentWidth: contentWidth * scale,
    contentHeight: contentHeight * scale,
  }
}

const SHRINK_STEPS = 7
/** 自动缩小到 4pt 为止，再小印出来就看不清了。 */
const SMALLEST_FONT_SIZE = 4 * 25.4 / 72
const LINE_SLACK = 0.01

const DEFAULT_FONT_SIZE = 3.5

/** 高度没填时百分比字号没有框高可用，按默认字号算。 */
const baseFontSize = (block: RenderReadyTextBlock, height: number) => (
  evaluateRenderLength(block.fontSize, block.height ? height : DEFAULT_FONT_SIZE, DEFAULT_FONT_SIZE)
)

/** 按给定大小的框排版；`scale` 小于 1 时整体缩小。 */
function createTextLayouter(
  block: RenderReadyTextBlock,
  baseSize: number,
  rawMeasurer: TextMeasurePort,
  resourceContext?: CardRenderResourceContext,
): (width: number, height: number, scale?: number) => TextLayoutResult {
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
  const document = parseCardMarkup(block.content).document
  // 缩小时在放大的框里按原字号排版，再整体缩回来：行内字号、图标、描边一起变小，字也不用重新量
  return (width, height, scale = 1) => scaleLayout(layoutTextBlock({
    document,
    boxWidth: width / scale,
    boxHeight: height / scale,
    autoHeight: !block.height,
    baseFontFamily,
    baseFontSize: baseSize,
    baseFontWeight: block.fontWeight ?? 'normal',
    baseColor: block.color || '#000000',
    textAlign: block.textAlign ?? 'start',
    verticalAlign: block.verticalAlign ?? 'top',
    lineHeight: evaluateRenderLength(block.lineHeight, baseSize, baseSize * 1.2),
    writingMode: block.writingMode ?? 'horizontal-tb',
  }, measurer), scale)
}

/** 宽或高没填时文字要占多大：不折行的宽度，但不超过 `available`；已知的一边照着排。 */
export function measureBlockText(
  block: RenderReadyTextBlock,
  known: { width?: number; height?: number },
  available: { width: number; height: number },
  measurer: TextMeasurePort,
  resourceContext?: CardRenderResourceContext,
): { width: number; height: number } {
  const width = known.width ?? available.width
  const height = known.height ?? available.height
  const { contentWidth, contentHeight } = createTextLayouter(block, baseFontSize(block, height), measurer, resourceContext)(width, height)
  // 沿着一行的方向留一点余量，免得浮点误差把最后一个字挤到下一行；行尾悬出去的标点不算，否则框变宽又会重新折行
  return isHorizontal(block)
    ? { width: Math.min(contentWidth + LINE_SLACK, width), height: contentHeight }
    : { width: contentWidth, height: Math.min(contentHeight + LINE_SLACK, height) }
}

export function layoutBlockText(
  block: RenderReadyTextBlock,
  width: number,
  height: number,
  measurer: TextMeasurePort,
  resourceContext?: CardRenderResourceContext,
): TextLayoutResult {
  const baseSize = baseFontSize(block, height)
  const layouter = createTextLayouter(block, baseSize, measurer, resourceContext)
  const layoutAt = (scale: number) => layouter(width, height, scale)
  const full = layoutAt(1)
  if (block.overflow !== 'shrink' || SMALLEST_FONT_SIZE >= baseSize || fitsInside(full, block, width, height)) return full
  let low = SMALLEST_FONT_SIZE / baseSize
  let best = layoutAt(low)
  if (!fitsInside(best, block, width, height)) return best
  for (let step = 0, high = 1; step < SHRINK_STEPS; step += 1) {
    const middle = (low + high) / 2
    const layout = layoutAt(middle)
    if (fitsInside(layout, block, width, height)) [low, best] = [middle, layout]
    else high = middle
  }
  return best
}
