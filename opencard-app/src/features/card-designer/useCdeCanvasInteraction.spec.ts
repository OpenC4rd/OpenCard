import { defineComponent, h, nextTick, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { useCdeCanvasInteraction } from './useCdeCanvasInteraction'

function createHarness() {
  const nudgeSelection = vi.fn(() => true)
  const selectBlock = vi.fn()
  let interaction!: ReturnType<typeof useCdeCanvasInteraction>
  const wrapper = mount(defineComponent({
    setup() {
      const rootElement = ref<HTMLElement | null>(null)
      interaction = useCdeCanvasInteraction({ rootElement, selectedBlockId: ref('selected'), nudgeSelection, selectBlock })
      return () => h('div', {
        ref: rootElement, class: 'root', tabindex: -1,
        onKeydown: interaction.handleRootKeydown, onPointerdown: interaction.handleCanvasPointerDown,
      }, [h('input', { class: 'input' }), h('button', { class: 'button' }), h('span', { class: 'canvas' })])
    },
  }))
  return { interaction, nudgeSelection, selectBlock, wrapper }
}

describe('useCdeCanvasInteraction', () => {
  it('nudges by arrow keys, and only when the canvas itself has the keyboard', async () => {
    const { nudgeSelection, wrapper } = createHarness()
    const root = wrapper.get('.root')
    await wrapper.get('.input').trigger('keydown', { key: 'ArrowRight' })
    for (const modifier of ['ctrlKey', 'metaKey', 'altKey']) await root.trigger('keydown', { key: 'ArrowRight', [modifier]: true })
    const handled = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })
    handled.preventDefault()
    root.element.dispatchEvent(handled)
    expect(nudgeSelection).not.toHaveBeenCalled()

    await root.trigger('keydown', { key: 'ArrowRight' })
    await root.trigger('keydown', { key: 'ArrowUp', shiftKey: true })
    expect(nudgeSelection.mock.calls).toEqual([[1, 0], [0, -10]])
  })

  it('leaves Tab and Space to the browser', () => {
    const { wrapper } = createHarness()
    for (const key of ['Tab', ' ']) {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      wrapper.get('.root').element.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(false)
    }
  })

  it('focuses the canvas without stealing focus from interactive controls', async () => {
    const { interaction, selectBlock, wrapper } = createHarness()
    const focus = vi.spyOn(wrapper.get('.root').element as HTMLElement, 'focus')
    const press = (selector: string) => wrapper.get(selector).element
      .dispatchEvent(new MouseEvent('pointerdown', { button: 0, bubbles: true }))
    press('.input')
    press('.button')
    expect(focus).not.toHaveBeenCalled()
    press('.canvas')
    expect(focus).toHaveBeenCalledWith({ preventScroll: true })

    focus.mockClear()
    interaction.handleViewportBlockClick('block-2')
    await nextTick()
    expect(selectBlock).toHaveBeenCalledWith('block-2')
    expect(focus).toHaveBeenCalledWith({ preventScroll: true })
  })
})
