import { computed, onBeforeUnmount, ref } from 'vue'
import { clamp } from '../../model/number'
import {
  VIEWPORT_ZOOM_ANIMATION_EPSILON,
  VIEWPORT_ZOOM_ANIMATION_SMOOTHING,
  fitContentScale,
  wheelZoomFactor,
} from './viewportNavigation'

export type ViewportTransform = { x: number; y: number; scale: number }

interface FittedViewportOptions {
  viewportWidth: () => number
  viewportHeight: () => number
  contentWidth: () => number
  contentHeight: () => number
  padding: number
  minScale: number
  maxScale: number
}

/**
 * 内容先居中适应视口，`scale` 是相对适应的倍数（1 = 适应），`panX`/`panY` 是相对居中位置的偏移。
 * 缩放以指定点为中心、带平滑动画；拖动与按键平移立即生效。
 */
export function useFittedViewport(options: FittedViewportOptions) {
  const panX = ref(0)
  const panY = ref(0)
  const scale = ref(1)
  const targetPanX = ref(0)
  const targetPanY = ref(0)
  const targetScale = ref(1)
  let animationFrame: number | null = null

  const fitScale = computed(() => fitContentScale(
    options.contentWidth(), options.contentHeight(), options.viewportWidth(), options.viewportHeight(), options.padding,
  ))
  const renderedScale = computed(() => fitScale.value * scale.value)
  const baseOffsetX = (zoom: number) => (options.viewportWidth() - options.contentWidth() * fitScale.value * zoom) / 2
  const baseOffsetY = (zoom: number) => (options.viewportHeight() - options.contentHeight() * fitScale.value * zoom) / 2
  /** 内容左上角所在位置加缩放，直接用作 `transform`（`transform-origin: 0 0`）。 */
  const contentTransform = computed(() => (
    `translate(${baseOffsetX(scale.value) + panX.value}px, ${baseOffsetY(scale.value) + panY.value}px) scale(${renderedScale.value})`
  ))

  function normalizeTransform(value: ViewportTransform): ViewportTransform {
    return {
      x: Number.isFinite(value.x) ? value.x : 0,
      y: Number.isFinite(value.y) ? value.y : 0,
      scale: clamp(Number.isFinite(value.scale) ? value.scale : 1, options.minScale, options.maxScale),
    }
  }

  /** 立即跳到给定视角（缺省为适应），返回规整后的值。 */
  function applyTransform(value?: ViewportTransform): ViewportTransform {
    stopZoomAnimation()
    const next = normalizeTransform(value ?? { x: 0, y: 0, scale: 1 })
    panX.value = targetPanX.value = next.x
    panY.value = targetPanY.value = next.y
    scale.value = targetScale.value = next.scale
    return next
  }

  function resetView(): void {
    applyTransform()
  }

  function moveBy(deltaX: number, deltaY: number): void {
    stopZoomAnimation()
    panX.value += deltaX
    panY.value += deltaY
    targetPanX.value = panX.value
    targetPanY.value = panY.value
  }

  function zoomAt(nextValue: number, viewportX: number, viewportY: number): void {
    const previousScale = targetScale.value
    const nextScale = clamp(nextValue, options.minScale, options.maxScale)
    if (Math.abs(nextScale - previousScale) < 0.0001) return
    const previousRendered = fitScale.value * previousScale
    const contentX = (viewportX - baseOffsetX(previousScale) - targetPanX.value) / previousRendered
    const contentY = (viewportY - baseOffsetY(previousScale) - targetPanY.value) / previousRendered
    const nextRendered = fitScale.value * nextScale
    targetScale.value = nextScale
    targetPanX.value = viewportX - baseOffsetX(nextScale) - contentX * nextRendered
    targetPanY.value = viewportY - baseOffsetY(nextScale) - contentY * nextRendered
    startZoomAnimation()
  }

  function zoomBy(factor: number): void {
    zoomAt(targetScale.value * factor, options.viewportWidth() / 2, options.viewportHeight() / 2)
  }

  /** 以视口内 (viewportX, viewportY) 为中心按滚轮缩放。 */
  function zoomByWheel(event: WheelEvent, viewportX: number, viewportY: number): void {
    zoomAt(targetScale.value * wheelZoomFactor(event, options.viewportHeight() || window.innerHeight), viewportX, viewportY)
  }

  function startZoomAnimation(): void {
    if (animationFrame !== null) return
    const animate = () => {
      const scaleDelta = targetScale.value - scale.value
      const panXDelta = targetPanX.value - panX.value
      const panYDelta = targetPanY.value - panY.value
      if (Math.abs(scaleDelta) < VIEWPORT_ZOOM_ANIMATION_EPSILON
        && Math.abs(panXDelta) < VIEWPORT_ZOOM_ANIMATION_EPSILON
        && Math.abs(panYDelta) < VIEWPORT_ZOOM_ANIMATION_EPSILON) {
        scale.value = targetScale.value
        panX.value = targetPanX.value
        panY.value = targetPanY.value
        animationFrame = null
        return
      }
      scale.value += scaleDelta * VIEWPORT_ZOOM_ANIMATION_SMOOTHING
      panX.value += panXDelta * VIEWPORT_ZOOM_ANIMATION_SMOOTHING
      panY.value += panYDelta * VIEWPORT_ZOOM_ANIMATION_SMOOTHING
      animationFrame = requestAnimationFrame(animate)
    }
    animationFrame = requestAnimationFrame(animate)
  }

  function stopZoomAnimation(): void {
    if (animationFrame !== null) cancelAnimationFrame(animationFrame)
    animationFrame = null
    targetScale.value = scale.value
    targetPanX.value = panX.value
    targetPanY.value = panY.value
  }

  onBeforeUnmount(stopZoomAnimation)

  return {
    panX, panY, scale, fitScale, renderedScale, contentTransform,
    applyTransform, resetView, moveBy, zoomAt, zoomBy, zoomByWheel, stopZoomAnimation,
  }
}
