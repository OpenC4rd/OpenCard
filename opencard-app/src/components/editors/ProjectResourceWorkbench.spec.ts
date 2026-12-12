import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { useAppStateStore } from '../../features/app-state/store/appStateStore'
import { normalizeAppState } from '../../features/app-state/model/appState'
import OcDock from '../standard/OcDock.vue'
import ProjectResourceWorkbench from './ProjectResourceWorkbench.vue'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

describe('ProjectResourceWorkbench', () => {
  it('collapses its own panel without touching other pages', async () => {
    const open = (layoutKey: string) => mount(ProjectResourceWorkbench, { props: { layoutKey }, slots: { inspector: 'x' } }).getComponent(OcDock)
    const icons = open('icons')
    const gitignore = open('gitignore')
    const width = gitignore.props('extent')

    icons.vm.$emit('toggle-collapse')
    await icons.vm.$nextTick()

    expect(icons.props('extent')).toBe(0)
    expect(gitignore.props('extent')).toBe(width)
    expect(open('icons').props('extent')).toBe(0)
    expect(Object.keys(useAppStateStore().state.value.layout.docks)).toEqual(['icons'])
  })

  it('reads stored layouts by page and drops broken ones', () => {
    const { docks } = normalizeAppState({ layout: { docks: { icons: { rightDockExtent: 300 }, gitignore: 'broken' } } }).layout
    expect(docks).toEqual({ icons: { rightDockExtent: 300 } })
  })
})
