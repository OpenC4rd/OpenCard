import { resolveCardResource, type CardRenderResourceContext } from '../cardRenderResources'
import type { CardSceneGraph } from '../geometry'
import type { RenderReadyImageBlock, RenderReadyTextBlock } from '../render.types'
import { parseCardMarkup, type CardMarkupBlockNode, type CardMarkupInlineNode } from '../markup'
import { resolveBlockFontFamily } from './paintStyle'
import { formatProjectIconPath } from '../../../shared/rich-text/projectIconReference'

export type LoadedAsset = HTMLImageElement | ImageBitmap

export type CanvasAssetStore = {
  loadImage(source: string): Promise<LoadedAsset | null>
  getImage(source: string): LoadedAsset | null
  preloadSceneAssets(scene: CardSceneGraph, resourceContext?: CardRenderResourceContext): Promise<void>
  onAssetLoaded(callback: () => void): () => void
  clear(): void
}

const MAX_RESOURCE_WAITS = 4
const FONT_WEIGHTS = { light: 300, normal: 400, bold: 700 }

/**
 * 浏览器只在用到时才读字体文件，画之前不要来，第一次画出的就是替代字体。加载不了时照样用替代字体画。
 * 返回字体是不是这次才到；不等 `loadingdone`，页面看不见时 WebKit 不发这个事件。
 */
async function loadFont(font: string, text: string): Promise<boolean> {
  if (typeof document === 'undefined') return false
  try {
    if (document.fonts?.check?.(font, text)) return false
    return Boolean((await document.fonts?.load?.(font, text))?.length)
  } catch { return false /* 字体环境自己会报告加载失败 */ }
}

/**
 * 解码后的图片整个应用共用一份：同一张图被设计画布、图层视图和导出各问一遍时只解码一次。
 * 最近用过的留下，放满后丢掉最久没用的 —— 文件改过以后旧地址（带旧修订号）不再有人问，自然被挤出去。
 */
const MAX_DECODED_IMAGES = 256
const decoding = new Map<string, Promise<LoadedAsset | null>>()
const decoded = new Map<string, LoadedAsset>()

function touch(src: string, image: LoadedAsset): LoadedAsset {
  decoded.delete(src)
  decoded.set(src, image)
  if (decoded.size > MAX_DECODED_IMAGES) {
    const oldest = decoded.keys().next().value!
    decoded.delete(oldest)
    decoding.delete(oldest)
  }
  return image
}

function decodeImage(src: string): Promise<LoadedAsset | null> {
  const known = decoding.get(src)
  if (known) return known
  const pending = (async (): Promise<LoadedAsset | null> => {
    if (typeof Image === 'undefined') return null
    const actualSrc = await prepareSvgSource(src)
    return new Promise<LoadedAsset | null>(resolve => {
      const image = new Image()
      if (!actualSrc.startsWith('data:')) {
        image.crossOrigin = 'anonymous'
      }
      image.onload = () => resolve(touch(src, image))
      image.onerror = () => {
        decoding.delete(src)
        resolve(null)
      }
      image.src = actualSrc
    })
  })()
  decoding.set(src, pending)
  return pending
}

/** 一个使用方的视角：图片是共用的，"我等的那张到了"只通知自己的监听者。 */
export function createCanvasAssetStore(): CanvasAssetStore {
  const listeners = new Set<() => void>()
  const awaited = new Set<string>()

  function notify(): void {
    for (const listener of listeners) {
      try { listener() } catch { /* 一个监听者出错不该拦住其余的 */ }
    }
  }

  function loadImage(source: string): Promise<LoadedAsset | null> {
    const src = source?.trim()
    if (!src) return Promise.resolve(null)
    const pending = decodeImage(src)
    if (!decoded.has(src) && !awaited.has(src)) {
      awaited.add(src)
      void pending.then(image => {
        awaited.delete(src)
        if (image) notify()
      })
    }
    return pending
  }

  function getImage(source: string): LoadedAsset | null {
    const src = source?.trim()
    if (!src) return null
    const loaded = decoded.get(src)
    if (loaded) return touch(src, loaded)
    void loadImage(src)
    return null
  }

  /** 走一遍场景，加载已经能拿到地址的素材；返回是否还有素材在等项目环境给结果。 */
  async function loadSceneAssets(scene: CardSceneGraph, resourceContext: CardRenderResourceContext): Promise<boolean> {
    const loads: Promise<unknown>[] = []
    let pending = false
    const request = (value: string, blockId: string, fieldKey: string) => {
      const resource = resolveCardResource({ value, expect: 'asset', blockId, fieldKey }, resourceContext)
      if (resource.kind === 'url') loads.push(loadImage(resource.src))
      else if (resource.kind === 'icon') loads.push(loadImage(resource.entry.src))
      else if (resource.kind === 'pending') pending = true
    }

    for (const { block } of scene.paintOrderNodes) {
      if (block.type === 'image-block') {
        const imageBlock = block as RenderReadyImageBlock
        if (imageBlock.source) request(imageBlock.source, imageBlock.id, 'source')
        if (imageBlock.maskSource) request(imageBlock.maskSource, imageBlock.id, 'maskSource')
      } else if (block.type === 'text-block') {
        const textBlock = block as RenderReadyTextBlock
        if (!textBlock.content) continue
        const families = new Set([resolveBlockFontFamily(textBlock.fontFamily, textBlock.id, 'fontFamily', resourceContext)])
        const weights = new Set([FONT_WEIGHTS[textBlock.fontWeight ?? 'normal'] ?? 400])
        const slants = new Set([''])
        visitInlineNodes(parseCardMarkup(textBlock.content).document.blocks, (ref) => {
          if (ref.type === 'img') request(ref.src, textBlock.id, 'content')
          else if (ref.type === 'span') {
            const { fontFamily, bold, italic, fillSource } = ref.style
            if (fontFamily) families.add(resolveBlockFontFamily(fontFamily, textBlock.id, 'content', resourceContext))
            if (bold) weights.add(FONT_WEIGHTS.bold)
            if (italic) slants.add('italic ')
            if (fillSource) request(fillSource, textBlock.id, 'content')
          } else if (ref.type === 'icon') {
            request(formatProjectIconPath({
              packageKey: ref.pkg ?? null,
              seriesKey: ref.key.includes('/') ? ref.key.split('/')[0]! : '',
              iconKey: ref.key.includes('/') ? ref.key.split('/')[1]! : ref.key,
            }), textBlock.id, 'content')
          }
        })
        for (const family of families) for (const weight of weights) for (const slant of slants) {
          loads.push(loadFont(`${slant}${weight} 16px ${family}`, textBlock.content).then(arrived => { if (arrived) notify() }))
        }
      }
    }

    await Promise.all(loads)
    return pending
  }

  /**
   * 项目环境第一次被问到某个素材时只回答"等待中"，查询本身才启动读取，所以要问过再等，
   * 等完再问一遍。图标包解开后图标还要再查一次文件，因此是循环；次数有上限，
   * 一个永远等不到的素材不能卡住整次渲染。
   */
  async function preloadSceneAssets(
    scene: CardSceneGraph,
    resourceContext?: CardRenderResourceContext,
  ): Promise<void> {
    await (typeof document !== 'undefined' && 'fonts' in document ? document.fonts.ready : undefined)
    if (!resourceContext) return

    const wait = resourceContext.hostEnvironment.waitForResources
    for (let attempt = 0; await loadSceneAssets(scene, resourceContext) && wait && attempt < MAX_RESOURCE_WAITS; attempt += 1) {
      await wait()
    }
  }

  return {
    loadImage,
    getImage,
    preloadSceneAssets,
    onAssetLoaded: (cb: () => void) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    clear: () => {
      listeners.clear()
      awaited.clear()
    },
  }
}

export function isSvgSource(src: string): boolean {
  if (!src) return false
  if (src.startsWith('data:image/svg+xml')) return true
  const clean = src.split(/[?#]/)[0] ?? ''
  return clean.toLowerCase().endsWith('.svg')
}

export function boostSvgResolution(svgText: string, targetMaxDim = 2048): string | null {
  if (!svgText || !svgText.trim()) return null

  // 1. 优先使用 DOMParser 解析与标准化 SVG
  if (typeof DOMParser !== 'undefined') {
    try {
      const parser = new DOMParser()
      const doc = parser.parseFromString(svgText, 'image/svg+xml')
      if (!doc.querySelector('parsererror')) {
        const svg = doc.documentElement
        if (svg && svg.tagName.toLowerCase() === 'svg') {
          let viewBox = svg.getAttribute('viewBox')
          let vbWidth = 0
          let vbHeight = 0

          if (viewBox) {
            const parts = viewBox.trim().split(/[\s,]+/).map(Number)
            if (parts.length === 4 && !parts.some(isNaN) && parts[2] > 0 && parts[3] > 0) {
              vbWidth = parts[2]
              vbHeight = parts[3]
            }
          }

          const rawWidth = svg.getAttribute('width')
          const rawHeight = svg.getAttribute('height')
          const attrW = rawWidth ? parseFloat(rawWidth) : 0
          const attrH = rawHeight ? parseFloat(rawHeight) : 0

          // 如果已经具有高分辨率（>= 目标分辨率），无需额外放大
          if (attrW >= targetMaxDim || attrH >= targetMaxDim) {
            return svgText
          }

          if (!viewBox && attrW > 0 && attrH > 0) {
            viewBox = `0 0 ${attrW} ${attrH}`
            svg.setAttribute('viewBox', viewBox)
            vbWidth = attrW
            vbHeight = attrH
          }

          if (vbWidth <= 0 || vbHeight <= 0) {
            vbWidth = attrW > 0 ? attrW : 100
            vbHeight = attrH > 0 ? attrH : 100
            if (!viewBox) {
              svg.setAttribute('viewBox', `0 0 ${vbWidth} ${vbHeight}`)
            }
          }

          const aspect = vbWidth / vbHeight
          let targetW: number
          let targetH: number
          if (aspect >= 1) {
            targetW = targetMaxDim
            targetH = Math.max(1, Math.round(targetMaxDim / aspect))
          } else {
            targetH = targetMaxDim
            targetW = Math.max(1, Math.round(targetMaxDim * aspect))
          }

          svg.setAttribute('width', String(targetW))
          svg.setAttribute('height', String(targetH))

          if (typeof XMLSerializer !== 'undefined') {
            return new XMLSerializer().serializeToString(doc)
          }
        }
      }
    } catch {
      // 降级到正则方案
    }
  }

  // 2. 正则降级方案
  try {
    const svgTagMatch = svgText.match(/<svg\b([^>]*)>/i)
    if (!svgTagMatch) return null
    const attrs = svgTagMatch[1]
    const viewBoxMatch = attrs.match(/viewBox\s*=\s*["']([^"']+)["']/i)
    let vbW = 0
    let vbH = 0
    if (viewBoxMatch) {
      const parts = viewBoxMatch[1].trim().split(/[\s,]+/).map(Number)
      if (parts.length === 4 && !parts.some(isNaN) && parts[2] > 0 && parts[3] > 0) {
        vbW = parts[2]
        vbH = parts[3]
      }
    }
    const widthMatch = attrs.match(/\bwidth\s*=\s*["']([^"']+)["']/i)
    const heightMatch = attrs.match(/\bheight\s*=\s*["']([^"']+)["']/i)
    const wVal = widthMatch ? parseFloat(widthMatch[1]) : 0
    const hVal = heightMatch ? parseFloat(heightMatch[1]) : 0

    if (wVal >= targetMaxDim || hVal >= targetMaxDim) {
      return svgText
    }

    if (vbW <= 0 || vbH <= 0) {
      vbW = wVal > 0 ? wVal : 100
      vbH = hVal > 0 ? hVal : 100
    }

    const aspect = vbW / vbH
    const targetW = aspect >= 1 ? targetMaxDim : Math.max(1, Math.round(targetMaxDim * aspect))
    const targetH = aspect >= 1 ? Math.max(1, Math.round(targetMaxDim / aspect)) : targetMaxDim

    let newAttrs = attrs
      .replace(/\bwidth\s*=\s*["'][^"']*["']/gi, '')
      .replace(/\bheight\s*=\s*["'][^"']*["']/gi, '')
    if (!viewBoxMatch) {
      newAttrs += ` viewBox="0 0 ${vbW} ${vbH}"`
    }
    newAttrs += ` width="${targetW}" height="${targetH}"`

    return svgText.replace(svgTagMatch[0], `<svg${newAttrs}>`)
  } catch {
    return null
  }
}

async function prepareSvgSource(src: string): Promise<string> {
  if (!isSvgSource(src)) return src
  try {
    let svgText: string | null = null
    if (src.startsWith('data:image/svg+xml')) {
      const commaIndex = src.indexOf(',')
      if (commaIndex !== -1) {
        const meta = src.slice(0, commaIndex)
        const rawContent = src.slice(commaIndex + 1)
        if (meta.includes('base64')) {
          svgText = typeof atob === 'function' ? atob(rawContent) : null
        } else {
          try {
            svgText = decodeURIComponent(rawContent)
          } catch {
            svgText = rawContent
          }
        }
      }
    } else if (typeof fetch === 'function') {
      const resp = await fetch(src)
      if (resp.ok) {
        svgText = await resp.text()
      }
    }

    if (!svgText) return src

    const boostedSvg = boostSvgResolution(svgText, 2048) ?? svgText
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(boostedSvg)}`
  } catch {
    return src
  }
}

function visitInlineNodes(blocks: readonly CardMarkupBlockNode[], visit: (node: CardMarkupInlineNode) => void) {
  function visitInline(node: CardMarkupInlineNode) {
    visit(node)
    if (node.type === 'span') node.children.forEach(visitInline)
  }

  for (const block of blocks) {
    if (block.type === 'paragraph') {
      block.children.forEach(visitInline)
    } else if (block.type === 'list') {
      for (const item of block.items) {
        for (const p of item) {
          p.children.forEach(visitInline)
        }
      }
    }
  }
}
