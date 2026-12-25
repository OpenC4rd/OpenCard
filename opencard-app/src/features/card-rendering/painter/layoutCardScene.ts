/** 画面上用的卡面布局：宽、高没填的块按文字和图片的实际大小撑开。绘制、选择框、导出和检查都从这里取。 */
import { iconSize, type IconSize } from '../../../shared/model/iconGeometry'
import { resolveCardResource, type CardRenderResourceContext } from '../cardRenderResources'
import { computeSceneLayout, type CardSceneGraph, type MeasureContent } from '../geometry'
import type { RenderReadyCardFace, RenderReadyImageBlock } from '../render.types'
import { createCanvasTextMeasurer, type TextMeasurePort } from '../text-layout'
import type { CanvasAssetStore } from './canvasAssetStore'
import { measureBlockText } from './layoutBlockText'

type LayoutOptions = {
  resourceContext?: CardRenderResourceContext
  /** 图片的大小从这里问；没读到的图片先按填满算，读到后要重新布局。 */
  assets?: CanvasAssetStore
  measurer?: TextMeasurePort
}

function imageRatio(block: RenderReadyImageBlock, { assets, resourceContext }: LayoutOptions): number | undefined {
  const resource = resourceContext
    ? resolveCardResource({ value: block.source, expect: 'asset', blockId: block.id, fieldKey: 'source' }, resourceContext)
    : { kind: 'url' as const, src: block.source }
  const sizeOf = (src: string): IconSize | undefined => {
    const image = assets?.getImage(src)
    if (!image) return undefined
    return 'naturalWidth' in image ? { width: image.naturalWidth, height: image.naturalHeight } : image
  }
  const size = resource.kind === 'icon' ? iconSize(resource.entry, sizeOf(resource.entry.src))
    : resource.kind === 'url' ? sizeOf(resource.src) : undefined
  return size && size.width > 0 && size.height > 0 ? size.width / size.height : undefined
}

export function layoutCardScene(face: RenderReadyCardFace, options: LayoutOptions = {}): CardSceneGraph {
  let measurer = options.measurer
  // 容器量自己和摆子项时会问同一个块，文字只排一次
  const measured = new Map<string, ReturnType<MeasureContent>>()
  const measure: MeasureContent = (block, known, available) => {
    if (block.type === 'text-block') {
      return measureBlockText(block, known, available, measurer ??= createCanvasTextMeasurer(), options.resourceContext)
    }
    // 没选图片就不占地方，和 HTML 一样
    if (block.type === 'image-block' && !block.source.trim()) return { width: 0, height: 0 }
    const ratio = block.type === 'qrcode-block' ? 1 : block.type === 'image-block' ? imageRatio(block, options) : undefined
    if (!ratio) return undefined
    const width = known.width ?? (known.height ?? Math.min(available.height, available.width / ratio)) * ratio
    return { width, height: width / ratio }
  }
  return computeSceneLayout(face, (block, known, available) => {
    const key = [block.id, known.width, known.height, available.width, available.height].join('|')
    if (!measured.has(key)) measured.set(key, measure(block, known, available))
    return measured.get(key)
  })
}
