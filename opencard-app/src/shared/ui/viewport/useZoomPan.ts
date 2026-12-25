import { onBeforeUnmount, ref } from 'vue'
import { clamp } from '../../model/number'
import { VIEWPORT_ZOOM_ANIMATION_EPSILON, VIEWPORT_ZOOM_ANIMATION_SMOOTHING } from './viewportNavigation'

export type ViewportTransform = { x: number; y: number; scale: number }

interface ZoomPanOptions {
  minScale: number
  maxScale: number
  /** 没有平移时，这个缩放下内容原点在视口里的位置；`viewportX` 是缩放中心，一个视口里并排几份内容时用来分辨是哪一份。 */
  originAt: (scale: number, viewportX: number) => { x: number; y: number }
  initial?: ViewportTransform
}

/** 各个画布共用的缩放和平移：缩放以指定点为中心、带平滑动画；平移立即生效。 */
export function useZoomPan({ minScale, maxScale, originAt, initial = { x: 0, y: 0, scale: 1 } }: ZoomPanOptions) {
  const start = normalize(initial)
  const panX = ref(start.x)
  const panY = ref(start.y)
  const scale = ref(start.scale)
  /** 动画要去的地方；没在动时就是现在的样子。 */
  let target = start
  let animationFrame: number | null = null

  const current = (): ViewportTransform => ({ x: panX.value, y: panY.value, scale: scale.value })

  function normalize(value: ViewportTransform): ViewportTransform {
    return {
      x: Number.isFinite(value.x) ? value.x : 0,
      y: Number.isFinite(value.y) ? value.y : 0,
      scale: clamp(Number.isFinite(value.scale) ? value.scale : 1, minScale, maxScale),
    }
  }

  function show({ x, y, scale: value }: ViewportTransform): void {
    panX.value = x
    panY.value = y
    scale.value = value
  }

  /** 换到给定视角，返回规整后的值。 */
  function applyTransform(value: ViewportTransform, animated = false): ViewportTransform {
    stopZoomAnimation()
    target = normalize(value)
    if (animated) animationFrame = requestAnimationFrame(animate)
    else show(target)
    return target
  }

  function moveBy(deltaX: number, deltaY: number): void {
    applyTransform({ x: panX.value + deltaX, y: panY.value + deltaY, scale: scale.value })
  }

  function zoomBy(factor: number, viewportX: number, viewportY: number): void {
    const next = clamp(target.scale * factor, minScale, maxScale)
    if (Math.abs(next - target.scale) < 0.0001) return
    const before = originAt(target.scale, viewportX)
    const after = originAt(next, viewportX)
    const ratio = next / target.scale
    target = {
      x: viewportX - after.x - (viewportX - before.x - target.x) * ratio,
      y: viewportY - after.y - (viewportY - before.y - target.y) * ratio,
      scale: next,
    }
    animationFrame ??= requestAnimationFrame(animate)
  }

  function animate(): void {
    const from = current()
    const step = (key: keyof ViewportTransform) => target[key] - from[key]
    if ((['x', 'y', 'scale'] as const).every(key => Math.abs(step(key)) < VIEWPORT_ZOOM_ANIMATION_EPSILON)) {
      show(target)
      animationFrame = null
      return
    }
    show({
      x: from.x + step('x') * VIEWPORT_ZOOM_ANIMATION_SMOOTHING,
      y: from.y + step('y') * VIEWPORT_ZOOM_ANIMATION_SMOOTHING,
      scale: from.scale + step('scale') * VIEWPORT_ZOOM_ANIMATION_SMOOTHING,
    })
    animationFrame = requestAnimationFrame(animate)
  }

  function stopZoomAnimation(): void {
    if (animationFrame !== null) cancelAnimationFrame(animationFrame)
    animationFrame = null
    target = current()
  }

  onBeforeUnmount(stopZoomAnimation)

  return { panX, panY, scale, applyTransform, moveBy, zoomBy, stopZoomAnimation, isAnimating: () => animationFrame !== null }
}
