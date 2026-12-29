// @vitest-environment jsdom
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import OcSearchBar from './OcSearchBar.vue'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

const options = ['父卡：III 级', '父卡：II 级', '冰 "霜"'].map(label => ({
  key: label, label, detail: 'card', icon: 'mdiMagnify' as const,
}))

function mountBar() {
  const wrapper = mount(OcSearchBar, {
    attachTo: document.body,
    global: { stubs: { OcCompletionPopup: true } },
    props: {
      options, status: '', open: true, text: '', picked: [],
      'onUpdate:open': (open: boolean) => wrapper.setProps({ open }),
      'onUpdate:text': (text: string) => wrapper.setProps({ text }),
      'onUpdate:picked': (picked: string[]) => wrapper.setProps({ picked }),
    },
  })
  const input = wrapper.get('input')
  return {
    wrapper, input,
    type: async (value: string) => { await input.setValue(value); await nextTick() },
    press: (key: string) => input.trigger('keydown', { key }),
  }
}

describe('OcSearchBar', () => {
  it('picks the suggested name with Tab, whatever punctuation it has, and removes it with Backspace', async () => {
    const { wrapper, type, press } = mountBar()
    await type('III')
    await press('Tab')
    await type('"')
    await press('Tab')
    expect(wrapper.props()).toMatchObject({ picked: ['父卡：III 级', '冰 "霜"'], text: '' })
    await press('Backspace')
    expect(wrapper.props('picked')).toEqual(['父卡：III 级'])
    wrapper.unmount()
  })

  it('picks with Enter only after choosing with the arrow keys', async () => {
    const { wrapper, type, press } = mountBar()
    await type('父卡')
    await press('Enter')
    expect(wrapper.props()).toMatchObject({ picked: [], text: '父卡' })
    await type('父卡：')
    await press('ArrowDown')
    await press('Enter')
    expect(wrapper.props('picked')).toEqual(['父卡：II 级'])
    wrapper.unmount()
  })

  it('closes the suggestions first, then the bar', async () => {
    const { wrapper, type, press } = mountBar()
    await type('父卡')
    await press('Escape')
    expect(wrapper.props('open')).toBe(true)
    await press('Escape')
    expect(wrapper.props('open')).toBe(false)
    wrapper.unmount()
  })
})
