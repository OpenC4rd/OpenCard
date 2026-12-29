import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick } from 'vue'
import { expect, it, vi } from 'vitest'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('./WorkbenchStart.vue', () => ({ default: {} }))

import WorkbenchPageContent from './WorkbenchPageContent.vue'

it('has the next editor ready one tick after switching files', async () => {
  let current: unknown = null
  const editor = (name: string) => ({
    key: name, props: {}, capture: (value: unknown) => { current = value },
    component: defineComponent({ setup: (_, { expose }) => { expose({ name }); return () => h('div', name) } }),
  })
  const wrapper = mount(WorkbenchPageContent, {
    props: { hasActiveEditor: true, editor: editor('a') }, global: { stubs: { transition: false } },
  })
  // 点问题面板里另一个文件的问题时，只等一次刷新就去找新编辑器。
  void wrapper.setProps({ editor: editor('b') })
  await nextTick()
  expect(current).toMatchObject({ name: 'b' })
  expect(wrapper.text()).toBe('b')
})
