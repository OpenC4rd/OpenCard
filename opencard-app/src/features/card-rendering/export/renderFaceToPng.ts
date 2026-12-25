import type { RenderReadyCardFace } from '../render.types'
import { computeSceneLayout, type CardSceneGraph } from '../geometry'
import { createCanvasAssetStore, type CanvasAssetStore } from '../painter/canvasAssetStore'
import { paintCardScene, type PaintSceneOptions } from '../painter/paintCardScene'
import { strokeSlotFrames } from '../painter/slotFrames'

export type RenderFaceToPngOptions = PaintSceneOptions & {
  dpi?: number
  scale?: number
  format?: 'png' | 'jpeg'
  /** 只对 JPEG 生效，0 到 1。 */
  quality?: number
  /** 标出槽位，只给预览用。 */
  showSlots?: boolean
  assets?: CanvasAssetStore
  signal?: AbortSignal
}

export async function renderFaceToPng(
  sceneOrFace: CardSceneGraph | RenderReadyCardFace,
  options: RenderFaceToPngOptions = {},
): Promise<Uint8Array> {
  if (options.signal?.aborted) {
    throw new DOMException('Export cancelled', 'AbortError')
  }

  const scene: CardSceneGraph = 'rootNodes' in sceneOrFace
    ? sceneOrFace
    : computeSceneLayout(sceneOrFace)

  const assets = options.assets ?? createCanvasAssetStore()
  await assets.preloadSceneAssets(scene, options.resourceContext)

  if (options.signal?.aborted) {
    throw new DOMException('Export cancelled', 'AbortError')
  }

  let scale = 1
  if (typeof options.dpi === 'number' && Number.isFinite(options.dpi) && options.dpi > 0) {
    const multiplier = typeof options.scale === 'number' && Number.isFinite(options.scale) && options.scale > 0 ? options.scale : 1
    scale = (options.dpi / 25.4) * multiplier
  } else if ('dpi' in sceneOrFace && typeof sceneOrFace.dpi === 'number' && sceneOrFace.dpi > 0) {
    const multiplier = typeof options.scale === 'number' && Number.isFinite(options.scale) && options.scale > 0 ? options.scale : 1
    scale = (sceneOrFace.dpi / 25.4) * multiplier
  } else if ('face' in sceneOrFace && typeof sceneOrFace.face.dpi === 'number' && sceneOrFace.face.dpi > 0) {
    const multiplier = typeof options.scale === 'number' && Number.isFinite(options.scale) && options.scale > 0 ? options.scale : 1
    scale = (sceneOrFace.face.dpi / 25.4) * multiplier
  } else {
    const rawScale = options.scale ?? 1
    scale = typeof rawScale === 'number' && Number.isFinite(rawScale) ? rawScale : 1
  }
  const bleed = scene.face.bleed ?? 0
  const width = Math.max(1, Math.round((scene.width + bleed * 2) * scale))
  const height = Math.max(1, Math.round((scene.height + bleed * 2) * scale))

  let canvas: OffscreenCanvas | HTMLCanvasElement | null = null
  try {
    if (typeof OffscreenCanvas !== 'undefined') {
      canvas = new OffscreenCanvas(width, height)
    } else if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
      canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
    }
  } catch {
    return new Uint8Array(0)
  }

  if (!canvas) return new Uint8Array(0)

  let ctx: CanvasRenderingContext2D | null = null
  try {
    ctx = (canvas.getContext('2d') as CanvasRenderingContext2D | null) ?? null
  } catch {
    return new Uint8Array(0)
  }
  if (!ctx) return new Uint8Array(0)

  const mimeType = `image/${options.format ?? 'png'}`
  ctx.save()
  ctx.scale(scale, scale)
  ctx.translate(bleed, bleed)
  paintCardScene(ctx, scene, assets, options)
  if (options.showSlots) strokeSlotFrames(ctx, scene, 2 / scale)
  ctx.restore()
  // JPEG 没有透明通道：不垫底时透明区域会变成黑色。绘制会先清空画布，所以画完再垫。
  if (options.format === 'jpeg') {
    ctx.globalCompositeOperation = 'destination-over'
    ctx.fillStyle = '#FFFFFF'
    ctx.fillRect(0, 0, width, height)
  }

  try {
    if ('convertToBlob' in canvas && typeof (canvas as OffscreenCanvas).convertToBlob === 'function') {
      const blob = await (canvas as OffscreenCanvas).convertToBlob({ type: mimeType, quality: options.quality })
      return new Uint8Array(await blob.arrayBuffer())
    }
    if ('toDataURL' in canvas && typeof (canvas as HTMLCanvasElement).toDataURL === 'function') {
      const dataUrl = (canvas as HTMLCanvasElement).toDataURL(mimeType, options.quality)
      const commaIdx = dataUrl.indexOf(',')
      const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl
      const binary = atob(base64)
      const bytes = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i)
      }
      return bytes
    }
  } catch {
    return new Uint8Array(0)
  }

  return new Uint8Array(0)
}

