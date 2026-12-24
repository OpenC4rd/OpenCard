import { ref, type Ref } from 'vue'

/** 鼠标点出来的焦点不画焦点环；`focusVisible` 还没进 TS 的 DOM 类型。 */
export const POINTER_FOCUS: FocusOptions & { focusVisible?: boolean } = { preventScroll: true, focusVisible: false }

interface PointerPanOptions {
  panBy: (deltaX: number, deltaY: number) => void
  canStart?: () => boolean
  onStart?: () => void
}

/**
 * 左键或中键按住拖动画布：捕获指针，每次移动把位移交给 panBy。
 * 按下时阻止了默认行为，浏览器不会再顺带聚焦，这里手动聚焦画布，点过之后键盘快捷键才有效。
 */
export function usePointerPan(target: Ref<HTMLElement | null>, options: PointerPanOptions) {
  const isPanning = ref(false)
  let pointerId: number | null = null
  let lastX = 0
  let lastY = 0

  function onPointerDown(event: PointerEvent): void {
    if (options.canStart?.() === false || (event.button !== 0 && event.button !== 1)) return
    event.preventDefault()
    target.value?.focus(POINTER_FOCUS)
    options.onStart?.()
    isPanning.value = true
    pointerId = event.pointerId
    lastX = event.clientX
    lastY = event.clientY
    target.value?.setPointerCapture(event.pointerId)
  }

  function onPointerMove(event: PointerEvent): void {
    if (!isPanning.value || pointerId !== event.pointerId) return
    options.panBy(event.clientX - lastX, event.clientY - lastY)
    lastX = event.clientX
    lastY = event.clientY
  }

  function stopPanning(event?: PointerEvent): void {
    if (event && pointerId !== event.pointerId) return
    if (event && target.value?.hasPointerCapture(event.pointerId)) target.value.releasePointerCapture(event.pointerId)
    isPanning.value = false
    pointerId = null
  }

  return { isPanning, onPointerDown, onPointerMove, stopPanning }
}
