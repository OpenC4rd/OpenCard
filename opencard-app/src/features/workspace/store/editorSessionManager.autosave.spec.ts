import { defineComponent, h, ref } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import enUS from '../../../locales/en-US'
import { EMPTY_PROJECT_ICON_CATALOG } from '../services/projectIconCatalog'
import { useWorkbenchEditorHost } from '../../shell/composables/useWorkbenchEditorHost'
import ProjectIconRegistryWorkbench from '../../../components/editors/ProjectIconRegistryWorkbench.vue'

const mocks = vi.hoisted(() => ({
  readFile: vi.fn(),
  saveFile: vi.fn(),
}))
vi.mock('./projectStore', () => ({
  useProjectStore: () => ({
    projectPath: { value: 'D:/project' }, resourceEnvironment: { value: null },
    projectIconCatalog: { value: EMPTY_PROJECT_ICON_CATALOG },
    resolveResourceAssetSrcFromFile: () => '',
    resolveProjectInternalPath: (path: string) => `D:/project/.opencard/${path}`,
    readFile: mocks.readFile,
    saveFile: mocks.saveFile,
  }),
}))
vi.mock('../../../components/editors/MonacoEditor.vue', () => ({ default: {} }))

import { createEditorSessionManager } from './editorSessionManager'

describe('editorSessionManager project profile manual save', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.readFile.mockResolvedValue('{}')
    mocks.saveFile.mockImplementation(async (_path: string, content: string) => content)
  })

  it('persists a real icon registry editor update through history and automatic saving, then reopens it', async () => {
    let diskContent = '{"iconSeries":[]}'
    mocks.readFile.mockImplementation(async () => diskContent)
    mocks.saveFile.mockImplementation(async (_path: string, content: string) => {
      diskContent = content
      return content
    })
    const store = createEditorSessionManager()
    const session = await store.open('D:/project/.opencard/icons')
    const host = useWorkbenchEditorHost({
      activeSession: store.activeSession, comparison: ref(null), editorProps: ref({}),
      reportIssues: () => {}, openFile: () => {}, trashFile: () => {}, addPackage: () => {}, translate: key => key,
    })
    const wrapper = mount(defineComponent({ setup: () => () => h(host.mount.value!.component, { ...host.mount.value!.props, ref: host.mount.value!.capture }) }), {
      global: { plugins: [createI18n({ legacy: false, locale: 'en-US', messages: { 'en-US': enUS } })] },
    })
    try {
      wrapper.getComponent(ProjectIconRegistryWorkbench).vm.$emit('update:series', [{ key: 'cards', name: 'Cards', icons: [] }])
      await flushPromises()
      await vi.waitFor(() => expect(mocks.saveFile).toHaveBeenCalledOnce())
      expect(JSON.parse(diskContent).iconSeries).toEqual([{ key: 'cards', name: 'Cards', icons: [] }])
      expect(store.activeSession.value?.state.isDirty).toBe(false)
      wrapper.unmount()
      store.closeSession(session.state.id)
      const reopened = await store.open('D:/project/.opencard/icons')
      expect(JSON.parse(reopened.state.draftContent).iconSeries[0].key).toBe('cards')
      store.closeSession(reopened.state.id)
    } finally { if (wrapper.exists()) wrapper.unmount(); store.dispose() }
  })

  it('keeps an immediate save quiet while it runs, and flags the session only when it fails', async () => {
    mocks.readFile.mockResolvedValue('{"iconSeries":[]}')
    let finish: (value: string) => void = () => {}
    let fail: (error: Error) => void = () => {}
    mocks.saveFile.mockImplementation(() => new Promise<string>((resolve, reject) => { finish = resolve; fail = reject }))
    const store = createEditorSessionManager()
    const session = await store.open('D:/project/.opencard/icons')
    try {
      session.updateContent('{"iconSeries":[{"key":"a","name":"A","icons":[]}]}')
      expect(session.state).toMatchObject({ isDirty: true, autoSavePending: true })
      await vi.waitFor(() => expect(mocks.saveFile).toHaveBeenCalledOnce())
      finish(session.state.draftContent)
      await vi.waitFor(() => expect(session.state).toMatchObject({ isDirty: false, autoSavePending: false }))

      session.updateContent('{"iconSeries":[]}')
      await vi.waitFor(() => expect(mocks.saveFile).toHaveBeenCalledTimes(2))
      fail(new Error('disk full'))
      // The edit never reached disk: now the session is dirty in the way that asks the user to act.
      await vi.waitFor(() => expect(session.state).toMatchObject({ isDirty: true, autoSavePending: false }))
    } finally { store.dispose() }
  })

  it('keeps profile edits dirty until explicitly saved', async () => {
    const store = createEditorSessionManager()
    const session = await store.open('.opencard/project.json')
    session.updateContent('{"name":"Demo"}')
    expect(mocks.saveFile).not.toHaveBeenCalled()
    expect(store.sessions.value.find(candidate => candidate.state.id === session.state.id)?.state.isDirty).toBe(true)
    await session.save()
    expect(mocks.saveFile).toHaveBeenCalledWith('.opencard/project.json', '{"name":"Demo"}')
    expect(store.sessions.value.find(candidate => candidate.state.id === session.state.id)?.state.isDirty).toBe(false)
  })

  it('keeps normalized saved content and its undo baseline consistent', async () => {
    const store = createEditorSessionManager()
    const session = await store.open('.opencard/project.json')
    session.updateContent('{ "name": "Demo" }')
    mocks.saveFile.mockResolvedValueOnce('{"name":"Demo"}')
    await session.save()
    expect(session.state.draftContent).toBe('{"name":"Demo"}')
    expect(session.state.isDirty).toBe(false)
    await session.undo()
    expect(session.state.isDirty).toBe(true)
    await session.redo()
    expect(session.state.isDirty).toBe(false)
    store.dispose()
  })

  it('preserves a newer draft while an explicit save is running', async () => {
    let finishSave: ((content: string) => void) | undefined
    mocks.saveFile.mockImplementationOnce(() => new Promise<string>(resolve => { finishSave = resolve }))
    const store = createEditorSessionManager()
    const session = await store.open('.opencard/project.json')
    session.updateContent('{"name":"First"}')
    const saving = session.save()
    await vi.waitFor(() => expect(finishSave).toBeTypeOf('function'))
    session.updateContent('{"name":"Second"}')
    finishSave?.('{"name":"First"}')
    await saving
    expect(store.sessions.value.find(candidate => candidate.state.id === session.state.id)?.state).toMatchObject({
      savedContent: '{"name":"First"}',
      draftContent: '{"name":"Second"}',
      isDirty: true,
    })
  })

  it('does not restore an old path when a pending save finishes after rename', async () => {
    const store = createEditorSessionManager()
    const session = await store.open('.opencard/project.json')
    session.updateContent('{"name":"Demo"}')
    let finish!: (content: string) => void
    mocks.saveFile.mockImplementationOnce(() => new Promise<string>(resolve => { finish = resolve }))
    const saving = session.save()
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
    store.remapSessionPaths('.opencard/project.json', '.opencard/renamed.json')
    finish('{"name":"Demo"}')
    await saving
    expect(session.state.path).toBe('.opencard/renamed.json')
    expect(store.activeSession.value).toBe(session)
    store.dispose()
  })

  it('keeps dictionary edits isolated until explicit save', async () => {
    const store = createEditorSessionManager()
    const session = await store.open('.opencard/locale.json')
    session.updateContent('{"base":{"title":"Hello"}}')
    expect(mocks.saveFile).not.toHaveBeenCalled()

    await session.save()
    expect(mocks.saveFile).toHaveBeenCalledWith(
      '.opencard/locale.json',
      '{"base":{"title":"Hello"}}',
    )
  })
})
