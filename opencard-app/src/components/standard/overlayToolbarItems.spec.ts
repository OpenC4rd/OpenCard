import { describe, expect, it, vi } from 'vitest'
import { createViewportToolbarItems, handleViewportToolbar } from './overlayToolbarItems'

const labels = { zoomOut: '', scale: '', fit: '', zoomIn: '' }

describe('viewport toolbar', () => {
  it('shows the scale as a percentage, or an ellipsis before it is measured', () => {
    expect(createViewportToolbarItems(1.254, labels)[1]).toMatchObject({ type: 'input', value: '125%' })
    expect(createViewportToolbarItems(null, labels)[1]).toMatchObject({ value: '…' })
  })

  it('zooms to a typed percentage and ignores anything else', () => {
    const actions = { zoomBy: vi.fn(), reset: vi.fn() }
    handleViewportToolbar({ key: 'viewport.scale', value: '150%' }, 0.5, actions)
    expect(actions.zoomBy).toHaveBeenLastCalledWith(3)
    for (const value of ['', 'abc', '0', '-5']) handleViewportToolbar({ key: 'viewport.scale', value }, 0.5, actions)
    expect(actions.zoomBy).toHaveBeenCalledTimes(1)
    expect(handleViewportToolbar({ key: 'switch-face' }, 1, actions)).toBe(false)
  })
})
