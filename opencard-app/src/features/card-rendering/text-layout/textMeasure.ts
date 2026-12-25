import type { TextMeasurePort, TextMetricsSample } from './textLayout.types'

type FontSpec = Parameters<TextMeasurePort['measureText']>[1]

/** 全角 / CJK 字符：竖排时直立，换行时可在任意两字之间断开。 */
export const CJK_CHAR_CLASS = '\\u2E80-\\u9FFF\\uAC00-\\uD7AF\\uF900-\\uFAFF\\uFF00-\\uFFEF\\u3000-\\u303F'
const CJK = new RegExp(`[${CJK_CHAR_CLASS}]`)

export function isCjkChar(char: string): boolean {
  return CJK.test(char)
}

/** 确定性度量：CJK 一个字号宽，空格 0.3，其余 0.5；ascent 0.8 / descent 0.2。测试和无画布环境用。 */
export function createMockTextMeasurer(): TextMeasurePort {
  return {
    measureText(text, font): TextMetricsSample {
      let width = 0
      for (const char of text) width += (isCjkChar(char) ? 1 : char === ' ' ? 0.3 : 0.5) * font.fontSize
      return { width, ascent: font.fontSize * 0.8, descent: font.fontSize * 0.2 }
    },
    resolveIconAspectRatio: () => 1,
  }
}

const WEIGHTS = { light: 300, normal: 400, bold: 700 } as const

function createDefaultContext(): CanvasRenderingContext2D | null {
  try {
    if (typeof OffscreenCanvas !== 'undefined') {
      return new OffscreenCanvas(1, 1).getContext('2d') as unknown as CanvasRenderingContext2D | null
    }
    if (typeof document !== 'undefined') return document.createElement('canvas').getContext('2d')
  } catch {
    // 无画布环境：落到 mock
  }
  return null
}

/**
 * 度量只取决于字体和文字，所以跟着画布上下文活过每一帧：同一张画布重画时不再重新量。
 * 字体到位后数字会变，那一刻起旧结果全部作废。字体还在读时量的是替代字体，只用这一次：
 * 页面看不见时 WebKit 不发 `loadingdone`，等不到它来作废。
 */
const measuredByContext = new WeakMap<object, { fonts: number, provisional: boolean, samples: Map<string, TextMetricsSample> }>()
const MAX_MEASURED_SAMPLES = 8192
let loadedFonts = 0
if (typeof document !== 'undefined') document.fonts?.addEventListener?.('loadingdone', () => { loadedFonts += 1 })

/**
 * 基于 Canvas `measureText` 的度量。拿不到 2D 上下文（SSR / node）时退回 mock 度量。
 * ascent / descent 优先取字体级别的包围盒，这样同一字体不同文字得到相同行高。
 */
export function createCanvasTextMeasurer(ctx?: CanvasRenderingContext2D): TextMeasurePort {
  const context = ctx ?? createDefaultContext()
  if (!context) return createMockTextMeasurer()
  let measured = measuredByContext.get(context)
  if (measured?.fonts !== loadedFonts || measured.provisional || measured.samples.size > MAX_MEASURED_SAMPLES) {
    measured = { fonts: loadedFonts, provisional: false, samples: new Map() }
    measuredByContext.set(context, measured)
  }
  const current = measured
  const cache = measured.samples
  return {
    measureText(text, font: FontSpec) {
      const key = `${font.fontFamily}|${font.fontSize}|${font.fontWeight}|${font.italic}|${text}`
      const hit = cache.get(key)
      if (hit) return hit
      context.font = `${font.italic ? 'italic ' : ''}${WEIGHTS[font.fontWeight]} ${font.fontSize}px ${font.fontFamily}`
      const metrics = context.measureText(text)
      current.provisional ||= typeof document !== 'undefined' && document.fonts?.status === 'loading'
      const sample = {
        width: metrics.width,
        ascent: metrics.fontBoundingBoxAscent ?? metrics.actualBoundingBoxAscent ?? font.fontSize * 0.8,
        descent: metrics.fontBoundingBoxDescent ?? metrics.actualBoundingBoxDescent ?? font.fontSize * 0.2,
      }
      cache.set(key, sample)
      return sample
    },
    resolveIconAspectRatio: () => 1,
  }
}
