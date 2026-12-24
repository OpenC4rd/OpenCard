import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref, shallowRef } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OcActionDefinition } from '../../../shared/ui/action/action.types'
import { createTestSession } from '../../editor-runtime/editorTestSession'
import type { EditorSession } from '../../editor-runtime/session/editorSession'
import { ICE, ROOT, cardObject, files, memoryFs, resetTestProject, useTestProject } from '../../ocstate/ocstateTestProject'
import { FakeTableSocket } from '../../table/fakeTableSocket'
import type { TableClient } from '../../table/tableClient'
import type { TablePlayer } from '../../table/tableProtocol'
import type { ProjectFileChange } from '../../workspace/model/projectFileChange'
import { confirmationRequest, resolveConfirmation } from '../services/appConfirmation'
import { createTestPage } from './createTestPage'
import { useShellNavigation } from './useShellNavigation'

const tauri = vi.hoisted(() => ({ invoke: vi.fn(), store: {} as Record<string, unknown> }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('../components/TestPageContent.vue', () => ({ default: {} }))
vi.mock('@tauri-apps/plugin-fs', async () => (await import('../../ocstate/ocstateTestProject')).memoryFs)
vi.mock('@tauri-apps/api/core', () => ({ convertFileSrc: (path: string) => path, isTauri: () => false, invoke: tauri.invoke }))
vi.mock('../../workspace/store/projectStore', () => ({ useProjectStore: () => tauri.store }))
const app = vi.hoisted(() => ({ nickname: '', remember: vi.fn() }))
vi.mock('../../app-state/store/appStateStore', () => ({
  useAppStateStore: () => ({ state: { value: { nickname: app.nickname } }, rememberNickname: app.remember }),
}))
const notices = vi.hoisted(() => ({ notifyAppError: vi.fn(), notifyError: vi.fn(), notifySuccess: vi.fn(), notifyWarning: vi.fn() }))
vi.mock('../../notifications/titlebarNotices', () => notices)

const projectPath = ref('')
const fileChanges = shallowRef<readonly ProjectFileChange[]>([])
const sessions = shallowRef<readonly EditorSession[]>([])
const objectSources = { fingerprints: vi.fn(), refresh: vi.fn(), open: vi.fn(async () => undefined) }
const navigation = useShellNavigation()
let test: ReturnType<typeof createTestPage>
let wrapper: ReturnType<typeof mount>

/** 一张桌子，上面有几张冰。 */
const tableFile = (count = 1) => JSON.stringify({
  format: 'ocstate', version: 1, root: 'table',
  objects: { table: { slots: { area: {} }, faces: { top: { w: 1, h: 1, image: 'desk.png' } } }, ice: ICE },
  entities: { table: { object: 'table' }, ...Object.fromEntries(Array.from({ length: count }, (_, n) => [`e${n}`, { object: 'ice' }])) },
})

beforeEach(() => {
  vi.clearAllMocks()
  resetTestProject()
  files.set(`${ROOT}/b.ocstate`, tableFile())
  files.set(`${ROOT}/tables/a.ocstate`, tableFile(2))
  projectPath.value = ROOT
  fileChanges.value = []
  sessions.value = []
  app.nickname = ''
  tauri.store = {
    ...useTestProject(), projectPath, fileChanges, readFile: memoryFs.readTextFile,
    resolveProjectPath: (path: string) => (path.startsWith('/') ? path : `${ROOT}/${path}`),
    scanProjectEntries: async () => [...files.keys()].map(path => ({ name: path.slice(ROOT.length + 1), isFile: true, isDirectory: false })),
  }
  tauri.invoke.mockImplementation(async (command: string, { lan } = { lan: false }) => {
    if (command === 'start_table_host') return { port: 17326, code: '482915', hostKey: 'key' }
    return command === 'share_table_host' ? { addresses: lan ? ['192.168.1.5'] : [] } : null
  })
  vi.stubGlobal('WebSocket', FakeTableSocket)
  vi.stubGlobal('fetch', vi.fn(async () => ({ json: async () => ({ name: '别人的桌子' }) })))
  FakeTableSocket.opened = []
  wrapper = mount(defineComponent({ setup() {
    test = createTestPage({ sessions, objectSources, exportBusy: ref(false) })
    return () => h('div')
  } }))
})
afterEach(() => {
  wrapper.unmount()
  resolveConfirmation(false)
  navigation.selectSpace('welcome')
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const host = () => FakeTableSocket.last
const client = () => test.page.contentProps.value.client as TableClient | null
const lists = () => test.page.sidebar.value[0]!.lists
const list = () => lists()[0]!.content!
const actions = () => (test.page.header.value!.actions as OcActionDefinition[]).map(({ key }) => key)
const act = async (key: string) => { void test.page.header.value!.onAction!(key); await flushPromises() }
const calls = (command: string) => tauri.invoke.mock.calls.filter(([name]) => name === command).map(([, args]) => args)
const me = { id: 'p1', name: '房主', host: true, online: true }
const friend = { id: 'p2', name: '小红', online: true }

/** 从编辑器点试玩，等主机起来、自己连上。 */
async function start(path = `${ROOT}/b.ocstate`, players: TablePlayer[] = [me]): Promise<void> {
  test.start(path)
  await flushPromises()
  host().welcome(calls('start_table_host').slice(-1)[0].state, { players })
}
const touch = () => host().say({ type: 'applied', seq: 11, by: 'p1', ops: [{ type: 'rotate', id: 'e0', rotation: 90 }] })
const join = async () => {
  (test.page.overlayProps!.value.onJoin as (invite: object, name: string) => void)({ base: 'http://10.0.0.9:1', code: '77' }, '小明')
  await flushPromises()
}

describe('playing a table of the project', () => {
  it('lists the tables without starting anything until one is chosen', async () => {
    navigation.selectSpace('test')
    await flushPromises()
    expect(list().data.rootKeys).toEqual(['b.ocstate', 'tables/a.ocstate'])
    expect(tauri.invoke).not.toHaveBeenCalled()
    expect(actions()).toEqual([])

    files.set(`${ROOT}/c.ocstate`, tableFile())
    fileChanges.value = [{ path: `${ROOT}/records/x.ocrecord/record.jsonl`, kind: 'structure' }]
    await flushPromises()
    expect(list().data.rootKeys).not.toContain('c.ocstate')
    fileChanges.value = [{ path: `${ROOT}/c.ocstate`, kind: 'structure' }]
    await flushPromises()
    expect(list().data.rootKeys).toContain('c.ocstate')

    list().onSelectionChange!({ selectedKeys: ['tables/a.ocstate'] } as never)
    await flushPromises()
    expect(calls('start_table_host')).toHaveLength(1)
    expect(list().selectedKeys).toEqual(['tables/a.ocstate'])
  })

  it('hands the host definitions with pictures from the disk and nothing about where they came from', async () => {
    files.set(`${ROOT}/${ICE}/object.json`, cardObject({ source: { document: '秘密.ocdocument', profile: 'p', fingerprint: 'f' } }))
    await start(`${ROOT}/tables/a.ocstate`)
    const [{ name, recordFolder, state }] = calls('start_table_host')
    expect([name, recordFolder]).toEqual(['a', `${ROOT}/records`])
    expect(state.objects.table.faces.top.image).toBe(`${ROOT}/tables/desk.png`)
    expect(state.objects.ice).toEqual({ faces: {
      front: { w: 60, h: 90, image: `${ROOT}/${ICE}/front.png` }, back: { w: 60, h: 90, image: `${ROOT}/${ICE}/back.png` },
    } })
    expect(host().url).toBe('ws://127.0.0.1:17326/ws')
    expect(host().sent[0]).toMatchObject({ name: 'tablePlay.host', code: '482915', hostKey: 'key' })
    expect(client()!.status.value).toBe('online')
  })

  it('says why when the host does not start', async () => {
    tauri.invoke.mockRejectedValue('port')
    test.start(`${ROOT}/b.ocstate`)
    await flushPromises()
    expect(notices.notifyError).toHaveBeenCalledWith('tablePlay.startFailed')
    expect(client()).toBeNull()
    expect(test.page.contentProps.value.starting).toBe(false)
  })

  it('only hands out pictures from the project, and settles which table is the root', async () => {
    const odd = JSON.parse(tableFile())
    delete odd.root
    odd.objects.table.faces.top.image = '../外面.png'
    odd.objects.spare = { faces: { front: { w: 1, h: 1, image: 5 } } }
    files.set(`${ROOT}/b.ocstate`, JSON.stringify(odd))
    await start()
    const { state } = calls('start_table_host')[0]
    expect(state.root).toBe('table')
    expect([state.objects.table.faces.top.image, state.objects.spare.faces.front.image]).toEqual(['', ''])
  })

  it('connects to the last one chosen, however fast the clicks', async () => {
    let first!: (value: object) => void
    tauri.invoke.mockImplementationOnce(() => new Promise(resolve => { first = resolve }))
    test.start(`${ROOT}/b.ocstate`)
    await flushPromises()
    test.start(`${ROOT}/tables/a.ocstate`)
    await flushPromises()
    test.start(`${ROOT}/b.ocstate`)
    first({ port: 1, code: '1', hostKey: 'k' })
    await flushPromises()
    expect(test.page.header.value!.title).toBe('b')
    expect(client()).not.toBeNull()
    expect(host().url).toBe('ws://127.0.0.1:17326/ws')
    expect(test.page.contentProps.value.starting).toBe(false)
  })

  it('does not let an object refresh undo a newer opening', async () => {
    await start()
    vi.useFakeTimers()
    let updated!: (value: null) => void
    tauri.invoke.mockImplementationOnce(() => new Promise(resolve => { updated = resolve }))
    files.set(`${ROOT}/b.ocstate`, tableFile(4))
    test.start(`${ROOT}/b.ocstate`)
    await vi.advanceTimersByTimeAsync(0)
    fileChanges.value = [{ path: `${ROOT}/${ICE}/front.png`, kind: 'content' }]
    await nextTick()
    await vi.advanceTimersByTimeAsync(300)
    expect(calls('update_table_host')).toHaveLength(1)
    updated(null)
    await vi.advanceTimersByTimeAsync(0)
    expect(calls('update_table_host').map(({ restart, state }) => [restart, Object.keys(state.entities).length])).toEqual([[true, 5], [false, 5]])
  })

  it('stays connected while other spaces are visited, and leaves the table alone when nothing was changed', async () => {
    await start()
    navigation.selectSpace('workbench')
    test.start(`${ROOT}/b.ocstate`)
    await flushPromises()
    expect(navigation.isTest.value).toBe(true)
    expect(FakeTableSocket.opened).toHaveLength(1)
    expect(calls('start_table_host')).toHaveLength(1)
    expect(calls('update_table_host')).toEqual([])
  })

  it('restarts with what the editor shows, saved or not', async () => {
    await start()
    sessions.value = [createTestSession({ path: `${ROOT}/b.ocstate`, resourceKind: 'workspace', draftContent: tableFile(3) })]
    test.start(`${ROOT}/b.ocstate`)
    await flushPromises()
    expect(calls('update_table_host')).toEqual([{ restart: true, state: expect.objectContaining({ entities: JSON.parse(tableFile(3)).entities }) }])
    // 现在主机上就是这份了：重新开局不用再发一遍
    await act('playtest.restart')
    expect(calls('update_table_host')).toHaveLength(1)
    expect(host().sentOf('control')).toEqual([{ type: 'control', ref: 1, do: 'restart' }])
  })

  it('updates only the objects when their files change, from the table it started with', async () => {
    await start()
    vi.useFakeTimers()
    const settle = async (path: string) => {
      fileChanges.value = [{ path, kind: 'content' }]
      await nextTick()
      await vi.advanceTimersByTimeAsync(300)
    }
    files.set(`${ROOT}/b.ocstate`, tableFile(5))
    await settle(`${ROOT}/b.ocstate`)
    await settle(`${ROOT}/${ICE}/object.json`)
    expect(calls('update_table_host')).toEqual([])
    // 路径没变，图换了
    await settle(`${ROOT}/${ICE}/front.png`)
    expect(calls('update_table_host')).toEqual([{ restart: false, state: calls('start_table_host')[0].state }])
    files.set(`${ROOT}/${ICE}/object.json`, JSON.stringify({ faces: { front: { w: 5, h: 5 } } }))
    await settle(`${ROOT}/${ICE}/object.json`)
    expect(calls('update_table_host')).toHaveLength(2)
    expect(calls('update_table_host')[1].state.objects.ice).toEqual({ faces: { front: { w: 5, h: 5 } } })
    expect(Object.keys(calls('update_table_host')[1].state.entities)).toEqual(['table', 'e0'])
  })

  it('lets the host undo, record and open to the local network', async () => {
    await start()
    expect(actions()).toEqual(['undo-active-editor', 'redo-active-editor', 'playtest.restart', 'playtest.record', 'playtest.share', 'playtest.leave'])
    await act('undo-active-editor')
    await act('playtest.record')
    expect(host().sentOf('control').map(message => message.do)).toEqual(['undo', 'record-start'])
    host().say({ type: 'recording', on: true, name: 'b.ocrecord' })
    expect(test.page.header.value).toMatchObject({ subtitle: 'tablePlay.recording', iconTone: 'danger' })
    await act('playtest.record')
    expect(host().sentOf('control')[2]).toMatchObject({ do: 'record-stop' })
    host().say({ type: 'recording', on: false })
    expect(notices.notifySuccess).toHaveBeenCalledWith('tablePlay.recorded', expect.anything())
    // 没让它停却停了
    host().say({ type: 'recording', on: true, name: 'c.ocrecord' })
    await act('playtest.record')
    host().say({ type: 'recording', on: false })
    await act('playtest.record')
    host().say({ type: 'recording', on: true })
    host().say({ type: 'recording', on: false })
    expect(notices.notifyWarning).toHaveBeenCalledWith('ocstateEditor.errors.record-failed')

    await act('playtest.share')
    expect(test.page.contentProps.value.invites).toEqual(['http://192.168.1.5:17326/?code=482915'])
    await act('playtest.share')
    expect(calls('share_table_host')).toEqual([{ lan: true }, { lan: false }])
    expect(test.page.contentProps.value.invites).toEqual([])
  })

  it('never saves, but does undo and redo from the keyboard', async () => {
    await start()
    for (const [key, shiftKey] of [['s', false], ['z', false], ['z', true]] as const) {
      const event = new KeyboardEvent('keydown', { key, shiftKey, metaKey: true, cancelable: true })
      await test.page.handleKeydown!(event)
      expect(event.defaultPrevented).toBe(true)
    }
    expect(host().sentOf('control').map(message => message.do)).toEqual(['undo', 'redo'])
  })

  it('tells everyone what came of a shuffle or a roll', async () => {
    await start(undefined, [me, friend])
    host().say({ type: 'applied', seq: 11, by: 'p1', did: ['shuffle'], ops: [] })
    host().say({ type: 'applied', seq: 12, by: 'p2', did: ['roll'], ops: [{ type: 'face', id: 'e0', face: 'back' }] })
    expect(notices.notifySuccess.mock.calls.map(([text]) => text)).toEqual(['tablePlay.shuffled', 'tablePlay.rolledBy'])
  })

  it('goes to the workbench when a source card is opened', async () => {
    const { open } = test.page.contentProps.value.objectSources as { open: (source: object) => Promise<void> }
    await open({ document: 'cards.ocdocument' })
    expect(objectSources.open).toHaveBeenCalled()
    expect(navigation.isWorkbench.value).toBe(true)
  })
})

describe('leaving a table', () => {
  it('asks before changing tables only when there is something to lose', async () => {
    await start()
    await start(`${ROOT}/tables/a.ocstate`)
    expect(confirmationRequest.value).toBeNull()
    expect(calls('start_table_host').map(({ name }) => name)).toEqual(['b', 'a'])

    touch()
    test.start(`${ROOT}/b.ocstate`)
    await flushPromises()
    expect(confirmationRequest.value!.message).toBe('tablePlay.leaveMessage.own')
    resolveConfirmation(false)
    await flushPromises()
    expect(calls('start_table_host')).toHaveLength(2)
    expect(client()!.status.value).toBe('online')

    host().say({ type: 'players', players: [me, friend] })
    await act('playtest.leave')
    expect(confirmationRequest.value!.message).toBe('tablePlay.leaveMessage.others')
    const line = host()
    resolveConfirmation(true)
    await flushPromises()
    expect(line.closed).toBe(true)
    expect(client()).toBeNull()
    // 关掉在后：排在前面的开局不会被它误关
    expect(tauri.invoke.mock.calls.slice(-1)[0]![0]).toBe('stop_table_host')
  })

  it('asks before the project is closed, and stops the host with it', async () => {
    expect(await test.confirmProjectClose()).toBe(true)
    await start()
    touch()
    const asked = test.confirmProjectClose()
    expect(confirmationRequest.value).not.toBeNull()
    resolveConfirmation(false)
    expect(await asked).toBe(false)
    expect(client()).not.toBeNull()

    projectPath.value = ''
    await flushPromises()
    expect(client()).toBeNull()
    expect(calls('stop_table_host')).toHaveLength(1)
    expect(lists()).toEqual([])
  })

  it('does not come up after the project was closed while the host was starting', async () => {
    let started!: (value: object) => void
    tauri.invoke.mockImplementationOnce(() => new Promise(resolve => { started = resolve }))
    test.start(`${ROOT}/b.ocstate`)
    await flushPromises()
    projectPath.value = ''
    started({ port: 1, code: '1', hostKey: 'k' })
    await flushPromises()
    expect(client()).toBeNull()
    expect(FakeTableSocket.opened).toHaveLength(0)
    expect(tauri.invoke.mock.calls.map(([name]) => name)).toEqual(['start_table_host', 'stop_table_host'])
  })
})

describe('joining the table of someone else', () => {
  it('needs no project, remembers the nickname and offers only to leave', async () => {
    projectPath.value = ''
    await test.page.sidebar.value[0]!.onAction!('playtest.join')
    expect(test.page.overlayProps!.value.open).toBe(true)
    await join()
    expect(test.page.overlayProps!.value.open).toBe(false)
    expect(app.remember).toHaveBeenCalledWith('小明')
    expect(host().url).toBe('ws://10.0.0.9:1/ws')
    expect(host().sent).toEqual([])
    host().welcome(JSON.parse(tableFile()), { you: 'p2', players: [me, friend] })
    expect(host().sent[0]).toEqual({ type: 'join', version: 1, name: '小明', code: '77' })
    expect(test.page.header.value!.title).toBe('别人的桌子')
    expect(actions()).toEqual(['playtest.leave'])
    expect(tauri.invoke).not.toHaveBeenCalled()
  })

  it('goes on when a project is opened or closed meanwhile', async () => {
    await join()
    host().welcome(JSON.parse(tableFile()), { you: 'p2', players: [me, friend] })
    expect(await test.confirmProjectClose()).toBe(true)
    projectPath.value = ''
    await flushPromises()
    expect(client()!.status.value).toBe('online')
  })

  it('stops the own host first', async () => {
    await start()
    await join()
    expect(calls('stop_table_host')).toHaveLength(1)
    expect(FakeTableSocket.opened).toHaveLength(2)
    expect(host().url).toBe('ws://10.0.0.9:1/ws')
  })
})
