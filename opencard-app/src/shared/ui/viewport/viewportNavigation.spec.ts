import { describe, expect, it, vi } from 'vitest'
import { fitContentScale, handleViewportKey, VIEWPORT_KEYBOARD_PAN_STEP, VIEWPORT_ZOOM_STEP } from './viewportNavigation'

describe('viewport navigation', () => {
  it('fits content inside the padded viewport and falls back to 1 for unknown sizes', () => {
    expect(fitContentScale(1000, 500, 800, 600, 32)).toBeCloseTo(0.768)
    expect(fitContentScale(0, 500, 800, 600, 32)).toBe(1)
  })

  it('maps keys to zoom, reset and pan, and leaves other keys alone', () => {
    const actions = { zoomBy: vi.fn(), reset: vi.fn(), panBy: vi.fn() }
    const press = (key: string) => handleViewportKey(new KeyboardEvent('keydown', { key, cancelable: true }), actions)
    expect(press('+')).toBe(true)
    expect(press('-')).toBe(true)
    expect(press('0')).toBe(true)
    expect(press('ArrowDown')).toBe(true)
    expect(press('a')).toBe(false)
    expect(actions.zoomBy.mock.calls).toEqual([[VIEWPORT_ZOOM_STEP], [1 / VIEWPORT_ZOOM_STEP]])
    expect(actions.reset).toHaveBeenCalledOnce()
    expect(actions.panBy).toHaveBeenCalledWith(0, -VIEWPORT_KEYBOARD_PAN_STEP)
  })
})
