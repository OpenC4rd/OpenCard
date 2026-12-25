import { mount } from '@vue/test-utils'
import { computed, h, nextTick } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import { createCardRenderResourceContext } from '../cardRenderResources'
import type { RenderReadyCardFace } from '../render.types'
import { useCardLayout } from './useCardLayout'

afterEach(() => vi.unstubAllGlobals())

it('measures an image again once it arrives', async () => {
  const waiting: { onload?: () => void }[] = []
  vi.stubGlobal('Image', class { naturalWidth = 200; naturalHeight = 100; onload?: () => void; constructor() { waiting.push(this) } })
  const face = {
    width: 40, height: 80,
    children: [{
      block: {
        id: 'image', type: 'image-block', source: 'https://example.com/late.png', width: '', height: '', visible: true,
        transformAnchor: 'cc', translateX: '', translateY: '', rotation: 0, scaleX: 1, scaleY: 1, zIndex: 0,
      },
      location: { anchor: 'lt', x: '', y: '' },
    }],
  } as unknown as RenderReadyCardFace
  const resources = createCardRenderResourceContext({ resolveRemoteResource: url => url, remoteResourcePolicy: { mode: 'allow-all' } as never })
  const onChange = vi.fn()
  const wrapper = mount({
    setup() {
      const { layout } = useCardLayout(onChange)
      const height = computed(() => layout(face, resources).nodeMap.get('image')!.localRect.height)
      return () => h('i', height.value)
    },
  })
  expect(wrapper.text()).toBe('80')
  await vi.waitFor(() => expect(waiting).toHaveLength(1))
  waiting[0]!.onload!()
  await vi.waitFor(() => expect(onChange).toHaveBeenCalled())
  await nextTick()
  expect(wrapper.text()).toBe('20')
})
