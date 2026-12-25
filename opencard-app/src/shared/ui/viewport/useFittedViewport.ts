import { computed } from 'vue'
import { fitContentScale, wheelZoomFactor } from './viewportNavigation'
import { useZoomPan } from './useZoomPan'

interface FittedViewportOptions {
  viewportWidth: () => number
  viewportHeight: () => number
  contentWidth: () => number
  contentHeight: () => number
  padding: number
  minScale: number
  maxScale: number
}

/** 内容先居中适应视口，`scale` 是相对适应的倍数（1 = 适应），`panX`/`panY` 是相对居中位置的偏移。 */
export function useFittedViewport(options: FittedViewportOptions) {
  const fitScale = computed(() => fitContentScale(
    options.contentWidth(), options.contentHeight(), options.viewportWidth(), options.viewportHeight(), options.padding,
  ))
  const originAt = (zoom: number) => ({
    x: (options.viewportWidth() - options.contentWidth() * fitScale.value * zoom) / 2,
    y: (options.viewportHeight() - options.contentHeight() * fitScale.value * zoom) / 2,
  })
  const view = useZoomPan({ minScale: options.minScale, maxScale: options.maxScale, originAt })
  const { panX, panY, scale } = view
  const renderedScale = computed(() => fitScale.value * scale.value)
  /** 内容左上角所在位置加缩放，直接用作 `transform`（`transform-origin: 0 0`）。 */
  const contentTransform = computed(() => {
    const { x, y } = originAt(scale.value)
    return `translate(${x + panX.value}px, ${y + panY.value}px) scale(${renderedScale.value})`
  })

  return {
    ...view,
    renderedScale,
    contentTransform,
    resetView: (): void => { view.applyTransform({ x: 0, y: 0, scale: 1 }) },
    zoomBy: (factor: number): void => view.zoomBy(factor, options.viewportWidth() / 2, options.viewportHeight() / 2),
    /** 以视口内 (viewportX, viewportY) 为中心按滚轮缩放。 */
    zoomByWheel: (event: WheelEvent, viewportX: number, viewportY: number): void =>
      view.zoomBy(wheelZoomFactor(event, options.viewportHeight() || window.innerHeight), viewportX, viewportY),
  }
}
