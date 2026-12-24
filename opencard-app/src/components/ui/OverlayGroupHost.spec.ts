import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import { activateMarker, disposeGroup } from '../../composables/overlayGroups'
import OverlayGroupHost from './OverlayGroupHost.vue'

afterEach(() => {
  disposeGroup('menu')
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

it('makes room for a line that is a fraction of a pixel wider than the browser rounds it to', async () => {
  // 内容想要 172.4px，scrollWidth 四舍五入成 172：照它定宽，最长的那行就会变成省略号
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(172)
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(80)
  const real = window.getComputedStyle.bind(window)
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
    const style = real(element, pseudo)
    return element.classList.contains('overlay-group-content') ? Object.assign(Object.create(style), { width: '172.4px' }) : style
  })
  activateMarker('menu', 'one', { anchor: document.body })
  const host = mount(OverlayGroupHost, { attachTo: document.body, props: { group: 'menu' } })
  await flushPromises()
  expect(document.querySelector<HTMLElement>('.overlay-group-content')!.style.width).toBe('173px')
  host.unmount()
})
