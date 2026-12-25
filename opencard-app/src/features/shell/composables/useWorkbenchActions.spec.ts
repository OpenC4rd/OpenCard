import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { defineComponent, ref, shallowRef } from 'vue'
import { i18n } from '../../../i18n'
import { titleBarNotices } from '../../notifications/titlebarNotices'
import { useWorkbenchActions } from './useWorkbenchActions'

/** 两层未读取的文件夹：读到 cards 才知道有 cards/sets。 */
const contents: Record<string, { name: string, isDirectory: boolean }[]> = {
  cards: [{ name: 'cards/sets', isDirectory: true }, { name: 'cards/fire.ocdocument', isDirectory: false }],
  'cards/sets': [{ name: 'cards/sets/ice.ocdocument', isDirectory: false }],
  images: [],
}

describe('useWorkbenchActions', () => {
  it('reads every unread folder once before filtering, skipping .git', async () => {
    const projectPath = ref('/project')
    const indexedEntries = shallowRef([
      { name: '.git', isDirectory: true }, { name: 'cards', isDirectory: true }, { name: 'images', isDirectory: true },
    ])
    const directoryStates = new Map<string, { status: string }>()
    const readDirectoryEntries = vi.fn(async (name: string) => {
      directoryStates.set(name, { status: 'ready' })
      indexedEntries.value = [...indexedEntries.value, ...contents[name]!]
    })
    let actions!: ReturnType<typeof useWorkbenchActions>
    mount(defineComponent({
      setup() {
        actions = useWorkbenchActions({
          projectPath, project: { indexedEntries, directoryStates, readDirectoryEntries },
        } as unknown as Parameters<typeof useWorkbenchActions>[0])
        return () => null
      },
    }), { global: { plugins: [i18n] } })

    await Promise.all([actions.loadProjectTree(), actions.loadProjectTree()])
    await actions.loadProjectTree()
    expect(readDirectoryEntries.mock.calls.map(([name]) => name)).toEqual(['cards', 'images', 'cards/sets'])
  })

  it('moves every planned entry, keeps open editors on them and reports the ones left behind', async () => {
    const moves = [{ from: '/p/a', to: '/p/cards/a' }, { from: '/p/b', to: '/p/cards/b' }]
    const remapSessionPaths = vi.fn()
    let actions!: ReturnType<typeof useWorkbenchActions>
    mount(defineComponent({
      setup() {
        actions = useWorkbenchActions({
          projectPath: ref('/p'), editor: { remapSessionPaths },
          project: { planEntryDrop: () => ({ directory: '/p/cards', moves }), moveEntryTo: async (from: string) => from === '/p/a' },
        } as unknown as Parameters<typeof useWorkbenchActions>[0])
        return () => null
      },
    }), { global: { plugins: [i18n] } })

    const move = { keys: ['/p/a', '/p/b'], targetKey: '/p/cards/fire.ocdocument', position: 'before' } as const
    expect(actions.projectDropRule(move)).toMatchObject({ landing: { targetKey: '/p/cards', position: 'inside' } })
    await actions.handleProjectMove(move)
    expect(remapSessionPaths.mock.calls).toEqual([['/p/a', '/p/cards/a']])
    expect(titleBarNotices.value[titleBarNotices.value.length - 1]?.message).toContain('1')
  })

  it('creates a file next to the selected one, or in the project root, and returns its path', async () => {
    const selectedProjectEntryKeys = ref<string[]>([])
    const createEntryWithAvailableName = vi.fn(async (parent: string, name: string) => `${parent}/${name}`)
    let actions!: ReturnType<typeof useWorkbenchActions>
    mount(defineComponent({
      setup() {
        actions = useWorkbenchActions({
          projectPath: ref('/p'), project: { createEntryWithAvailableName, setDirectoryExpanded: vi.fn() },
          tree: { selectedProjectEntryKeys, findProjectEntryByKey: (key: string) => ({ key, isDirectory: !key.includes('.') }) },
        } as unknown as Parameters<typeof useWorkbenchActions>[0])
        return () => null
      },
    }), { global: { plugins: [i18n] } })

    const path = await actions.createProjectEntry('opencard')
    expect(path).toMatch(/^\/p\/[^/]+\.ocdocument$/)
    expect(selectedProjectEntryKeys.value).toEqual([path])
    selectedProjectEntryKeys.value = ['/p/cards/fire.ocdocument']
    expect(await actions.createProjectEntry('folder')).toMatch(/^\/p\/cards\/[^/]+$/)
  })

  it('duplicates every selected entry once, selects the copies, and renames a single one', async () => {
    const selectedProjectEntryKeys = ref<string[]>(['/p/cards', '/p/cards/fire.ocdocument', '/p/a'])
    const beginRename = vi.fn(async () => undefined)
    let actions!: ReturnType<typeof useWorkbenchActions>
    mount(defineComponent({
      setup() {
        actions = useWorkbenchActions({
          projectPath: ref('/p'), beginRename: ref({ beginRename }),
          tree: { selectedProjectEntryKeys, findProjectEntryByKey: (key: string) => ({ key }) },
          project: { duplicateProjectEntry: async (path: string) => `${path} (2)` },
        } as unknown as Parameters<typeof useWorkbenchActions>[0])
        return () => null
      },
    }), { global: { plugins: [i18n] } })

    const duplicate = (key: string) => actions.handleProjectAction({ key, actionKey: 'project-entry-duplicate', source: 'context' })
    await duplicate('/p/a')
    expect(selectedProjectEntryKeys.value).toEqual(['/p/cards (2)', '/p/a (2)'])
    expect(beginRename).not.toHaveBeenCalled()
    await duplicate('/p/b')
    expect(selectedProjectEntryKeys.value).toEqual(['/p/b (2)'])
    expect(beginRename).toHaveBeenCalledWith('/p/b (2)')
  })
})
