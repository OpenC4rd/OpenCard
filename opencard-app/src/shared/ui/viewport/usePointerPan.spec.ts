import { describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { usePointerPan } from './usePointerPan'

describe('usePointerPan', () => {
  it('focuses the viewport on press so keyboard shortcuts work after a click', () => {
    const element = document.createElement('div')
    element.tabIndex = 0
    element.setPointerCapture = vi.fn()
    document.body.append(element)
    const pan = usePointerPan(ref(element), { panBy: vi.fn() })
    pan.onPointerDown(new MouseEvent('pointerdown', { button: 0, cancelable: true }) as PointerEvent)
    expect(document.activeElement).toBe(element)
    element.remove()
  })
})
