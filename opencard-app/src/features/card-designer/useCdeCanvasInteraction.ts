/** 画布的焦点与方向键：点画布后键盘归它，方向键微调选中块。快捷键命令在 `useCdeShortcuts`。 */
import { nextTick, type Ref } from 'vue'

type UseCdeCanvasInteractionOptions = {
  rootElement: Readonly<Ref<HTMLElement | null>>
  selectedBlockId: Readonly<Ref<string | null>>
  selectBlock: (blockId: string) => void
  /** 移动选中块，返回有没有真的移动。 */
  nudgeSelection: (deltaX: number, deltaY: number) => boolean
}

const ARROW_MOVEMENTS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
}

export function useCdeCanvasInteraction(options: UseCdeCanvasInteractionOptions) {
  function focusRoot(): void {
    options.rootElement.value?.focus({ preventScroll: true })
  }

  function handleRootKeydown(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.target !== options.rootElement.value
      || event.ctrlKey || event.metaKey || event.altKey) return
    const movement = ARROW_MOVEMENTS[event.key]
    if (!movement || !options.selectedBlockId.value) return
    const step = event.shiftKey ? 10 : 1
    if (!options.nudgeSelection(movement[0] * step, movement[1] * step)) return
    event.preventDefault()
    event.stopPropagation()
  }

  function handleCanvasPointerDown(event: PointerEvent): void {
    if (event.button !== 0) return
    const target = event.target
    if (
      target instanceof Element
      && target.closest('button, input, textarea, select, [contenteditable="true"]')
    ) return
    focusRoot()
  }

  function handleViewportBlockClick(blockId: string): void {
    options.selectBlock(blockId)
    void nextTick(focusRoot)
  }

  return { handleCanvasPointerDown, handleRootKeydown, handleViewportBlockClick }
}
