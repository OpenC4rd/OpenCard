/** 屏幕物理像素基准（96 CSS DPI）：1 mm 对应的屏幕 CSS 像素数 ≈ 3.7795 px */
export const SCREEN_PIXELS_PER_MM = 96 / 25.4
export const VIEWPORT_MIN_SCALE = 0.1 * SCREEN_PIXELS_PER_MM
export const VIEWPORT_MAX_SCALE = 20 * SCREEN_PIXELS_PER_MM
const VIEWPORT_WHEEL_ZOOM_SENSITIVITY = 0.0015
export const VIEWPORT_ZOOM_ANIMATION_SMOOTHING = 0.25
export const VIEWPORT_ZOOM_ANIMATION_EPSILON = 0.001
export const VIEWPORT_FIT_PADDING = 32

export type ViewportInsets = {
  top?: number
  right?: number
  bottom?: number
  left?: number
}

type ViewportSafeRegion = {
  left: number
  top: number
  width: number
  height: number
  centerX: number
  centerY: number
}

const VIEWPORT_WHEEL_LINE_HEIGHT = 16
const VIEWPORT_MAX_WHEEL_DELTA_PX = 240


function normalizeViewportWheelDelta(
  deltaY: number,
  deltaMode: number,
  pageHeight: number,
): number {
  let delta = deltaY
  if (deltaMode === WheelEvent.DOM_DELTA_LINE) delta *= VIEWPORT_WHEEL_LINE_HEIGHT
  else if (deltaMode === WheelEvent.DOM_DELTA_PAGE) delta *= pageHeight
  return Math.min(VIEWPORT_MAX_WHEEL_DELTA_PX, Math.max(-VIEWPORT_MAX_WHEEL_DELTA_PX, delta))
}

export function resolveViewportSafeRegion(
  width: number,
  height: number,
  insets: ViewportInsets = {},
): ViewportSafeRegion {
  const left = clampInset(insets.left, width)
  const top = clampInset(insets.top, height)
  const right = clampInset(insets.right, Math.max(0, width - left))
  const bottom = clampInset(insets.bottom, Math.max(0, height - top))
  const safeWidth = Math.max(1, width - left - right)
  const safeHeight = Math.max(1, height - top - bottom)
  return {
    left,
    top,
    width: safeWidth,
    height: safeHeight,
    centerX: left + safeWidth / 2,
    centerY: top + safeHeight / 2,
  }
}

function clampInset(value: number | undefined, maximum: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0
  return Math.min(maximum, Math.max(0, value))
}

/** 预览类画布共用的按键步长：+/- 每次缩放的倍数、方向键每次平移的像素。 */
export const VIEWPORT_ZOOM_STEP = 1.25
export const VIEWPORT_KEYBOARD_PAN_STEP = 32

/** 一次滚轮对应的缩放倍数。 */
export function wheelZoomFactor(event: Pick<WheelEvent, 'deltaY' | 'deltaMode'>, pageHeight: number): number {
  return Math.exp(-normalizeViewportWheelDelta(event.deltaY, event.deltaMode, pageHeight) * VIEWPORT_WHEEL_ZOOM_SENSITIVITY)
}

/** 内容按原尺寸装进视口（各留 padding 的一半）时的缩放；尺寸未知时为 1。 */
export function fitContentScale(
  contentWidth: number,
  contentHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  padding: number,
): number {
  if (contentWidth <= 0 || contentHeight <= 0 || viewportWidth <= 0 || viewportHeight <= 0) return 1
  return Math.min(Math.max(1, viewportWidth - padding) / contentWidth, Math.max(1, viewportHeight - padding) / contentHeight)
}

export interface ViewportKeyActions {
  zoomBy: (factor: number) => void
  reset: () => void
  panBy: (deltaX: number, deltaY: number) => void
}

/** 预览画布的按键：+/- 缩放、0 复位、方向键平移。认得的键会被消费并返回 true。 */
export function handleViewportKey(event: KeyboardEvent, actions: ViewportKeyActions): boolean {
  // 工具条里的文本框也在画布内：在那里打字不该缩放或平移。
  if (event.target instanceof HTMLInputElement) return false
  const step = VIEWPORT_KEYBOARD_PAN_STEP
  if (event.key === '+' || event.key === '=') actions.zoomBy(VIEWPORT_ZOOM_STEP)
  else if (event.key === '-') actions.zoomBy(1 / VIEWPORT_ZOOM_STEP)
  else if (event.key === '0') actions.reset()
  else if (event.key === 'ArrowLeft') actions.panBy(step, 0)
  else if (event.key === 'ArrowRight') actions.panBy(-step, 0)
  else if (event.key === 'ArrowUp') actions.panBy(0, step)
  else if (event.key === 'ArrowDown') actions.panBy(0, -step)
  else return false
  event.preventDefault()
  return true
}
