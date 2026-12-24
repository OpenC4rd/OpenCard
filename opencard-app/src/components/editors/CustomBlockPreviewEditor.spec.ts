import { shallowMount } from '@vue/test-utils'
import { defineComponent, shallowRef } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { createSimpleContainerBlock } from '../../entities/card/model'
import type { OcBlockDocument } from '../../features/card-rendering/customBlockRuntime'
import { EMPTY_PROJECT_ICON_CATALOG } from '../../features/workspace/services/projectIconCatalog'
import CustomBlockPreviewEditor from './CustomBlockPreviewEditor.vue'

const block = shallowRef<OcBlockDocument | null>(null)
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('../../features/workspace/store/projectStore', () => ({
  useProjectStore: () => ({
    projectPath: { value: '/p' },
    getRelativeProjectPathIfInside: (path: string) => path.startsWith('/p/') ? path.slice(3) : null,
    renderEnvironment: { value: {
      projectIconCatalog: EMPTY_PROJECT_ICON_CATALOG,
      customBlockCatalog: { resolve: (source: string) => source === 'blocks/a.ocblock' && block.value ? { scope: 'project', document: block.value } : null },
    } },
  }),
}))

const fitView = vi.fn()
const CardViewport = defineComponent({ name: 'CardViewport', props: ['face'], methods: { fitView }, template: '<div />' })

describe('CustomBlockPreviewEditor', () => {
  it('draws the block once its file has been read', async () => {
    const wrapper = shallowMount(CustomBlockPreviewEditor, {
      props: { session: { state: { path: '/p/blocks/a.ocblock' } } as never },
      global: { stubs: { CardViewport } },
    })
    expect(wrapper.findComponent(CardViewport).exists()).toBe(false)
    block.value = { type: 'ocblock', block: createSimpleContainerBlock({ id: 'root', background: '#123456' }), publicFields: {} }
    await wrapper.vm.$nextTick()
    expect(wrapper.getComponent(CardViewport).props('face').children[0]!.block).toMatchObject({ background: '#123456' })
    await wrapper.vm.$nextTick()
    expect(fitView).toHaveBeenCalled()
  })
})
