import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import CardCombinationDialog from './CardCombinationDialog.vue'
import type { CombinationRequest } from './cdeCardCombination'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

describe('CardCombinationDialog', () => {
  it('toggles cards by clicking, adds a range with Shift, and creates typed names', async () => {
    const instances = ['red', 'blue', '1', '2', '3'].map(id => ({ type: 'card-instance' as const, id, name: id, amount: '1', data: {} }))
    const wrapper = mount(CardCombinationDialog, {
      props: { initialCards: [], instances, displayName: text => ({ text, missing: [] }) },
      global: { stubs: { Teleport: true }, mocks: { $t: (key: string) => key } },
    })
    const rows = (column: number) => wrapper.findAll('[role="listbox"]')[column]!.findAll('[role="option"]')
    const click = (column: number, name: string, shiftKey = false) => rows(column)
      .find(row => row.text() === name)!.trigger('click', { shiftKey })

    await click(0, 'red')
    await click(0, 'blue')
    // 一列选走的，别的列不再列出。
    expect(rows(1).map(row => row.text())).toEqual(['1', '2', '3'])
    await click(1, '1')
    await click(1, '3', true)
    await click(1, '2')

    const search = wrapper.findAll('input:not([type="checkbox"])')[1]!
    await search.setValue('2、new、red')
    await search.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('submit')).toBeUndefined()
    await wrapper.get('form').trigger('submit')

    const [request] = wrapper.emitted('submit')![0] as [CombinationRequest]
    expect(request.columns.map(column => column.map(card => card.name))).toEqual([['red', 'blue'], ['1', '2', '3', 'new']])
  })
})
