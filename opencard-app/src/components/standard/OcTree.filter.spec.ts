import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import type { OcNodeCollection } from '../../shared/ui/node/node.types'
import OcTree from './OcTree.vue'

const data: OcNodeCollection = {
  rootKeys: ['cards', 'readme'],
  items: new Map([['cards', { label: 'cards' }], ['fire', { label: 'fire', renamable: true }], ['readme', { label: 'readme' }]]),
  children: new Map([['cards', ['fire']]]),
}

async function mountTree(filter: string) {
  const wrapper = mount(OcTree, { props: { data, filter }, global: { mocks: { $t: (key: string) => key } } })
  await flushPromises()
  return wrapper
}
const rows = (wrapper: Awaited<ReturnType<typeof mountTree>>) =>
  wrapper.findAll('[data-oc-tree-key]').map(row => row.attributes('data-oc-tree-key'))

describe('OcTree filter', () => {
  it('reveals matches in closed branches and collapses them without reporting an expansion', async () => {
    const wrapper = await mountTree('fire')
    expect(rows(wrapper)).toEqual(['cards', 'fire'])
    await wrapper.get('.oc-tree__icon-slot').trigger('click')
    await flushPromises()
    expect(rows(wrapper)).toEqual(['cards'])
    expect(wrapper.emitted('expansion-change')).toBeUndefined()
  })

  it('says so when nothing matches', async () => {
    expect((await mountTree('zzz')).get('.oc-tree__placeholder').text()).toBe('app.menu.filterEmpty')
  })

  it('does not save filter expansion from the selection, and syncs once the filter is cleared', async () => {
    const wrapper = await mountTree('fire')
    await wrapper.setProps({ selectedKeys: ['fire'], selectionExpansionMode: 'expand-exclusive' })
    expect(wrapper.emitted('expansion-sync')).toBeUndefined()
    await wrapper.setProps({ filter: '' })
    await flushPromises()
    expect(wrapper.emitted('expansion-sync')).toEqual([[{ expandedKeys: ['cards'] }]])
  })

  it('asks to clear the filter before renaming a hidden node', async () => {
    const wrapper = await mountTree('readme')
    await wrapper.vm.beginRename('fire')
    expect(wrapper.emitted('clear-filter')).toHaveLength(1)
  })
})
