import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import OcActionBar from './OcActionBar.vue'
import type { OcActionBarItem, OcActionInput } from '../../shared/ui/action/action.types'

function mountBar(input: Partial<OcActionInput> = {}) {
  const items: OcActionBarItem[] = [
    { type: 'input', key: 'scale', value: '100%', title: 'Zoom', width: 7, ...input },
    ...['a', 'b', 'c'].map(key => ({ key, title: key })),
  ]
  const wrapper = mount(OcActionBar, { attachTo: document.body, props: { items, overflow: 1 } })
  return { wrapper, field: wrapper.get<HTMLInputElement>('input') }
}

describe('OcActionInput', () => {
  it('stays on the bar while the actions fold', () => {
    const { wrapper, field } = mountBar()
    expect(field.attributes('aria-label')).toBe('Zoom')
    expect(wrapper.findAll('[data-action-key]').map(node => node.attributes('data-action-key'))).toEqual(['__oc-action-bar-more__'])
  })

  it('commits on Enter once and restores on Escape', async () => {
    const { wrapper, field } = mountBar()
    field.element.focus()
    await field.setValue('150')
    expect(wrapper.emitted('change')).toBeUndefined()
    await field.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('change')).toEqual([[{ key: 'scale', value: '150' }]])

    field.element.focus()
    await field.setValue('999')
    await field.trigger('keydown', { key: 'Escape' })
    expect(field.element.value).toBe('100%')
    expect(wrapper.emitted('change')).toHaveLength(1)
  })

  it('reports every keystroke when live, except while composing', async () => {
    const { wrapper, field } = mountBar({ live: true, value: '' })
    field.element.value = 'huo'
    await field.trigger('input', { isComposing: true })
    expect(wrapper.emitted('change')).toBeUndefined()
    field.element.value = '火'
    await field.trigger('compositionend')
    expect(wrapper.emitted('change')).toEqual([[{ key: 'scale', value: '火' }]])
  })

  it('clears on Escape when live', async () => {
    const { wrapper, field } = mountBar({ live: true, value: 'fire' })
    field.element.focus()
    await field.trigger('keydown', { key: 'Escape' })
    expect(wrapper.emitted('change')).toEqual([[{ key: 'scale', value: '' }]])
    expect(wrapper.emitted('blur')).toEqual([[{ key: 'scale' }]])
  })
})
