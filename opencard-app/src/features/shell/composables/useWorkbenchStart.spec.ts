import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { nextTick, ref, shallowRef } from 'vue'
import type { ExportDocumentSnapshot } from '../../exporting/exportTask'
import { useAppStateStore } from '../../app-state/store/appStateStore'
import WorkbenchStart from '../components/WorkbenchStart.vue'
import { startActions, useWorkbenchStart, type StartAction, type StartActionKey, type StartFacts } from './useWorkbenchStart'

const mocks = vi.hoisted(() => ({
  project: {} as Record<string, unknown>, scan: vi.fn(), changed: {} as Record<string, number>, notify: vi.fn(),
}))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string, params: object = {}) => [key, ...Object.values(params)].join(' ') }) }))
vi.mock('../../notifications/titlebarNotices', () => ({ notifyAppError: mocks.notify }))
vi.mock('../../workspace/store/projectStore', () => ({ useProjectStore: () => mocks.project }))
vi.mock('../../workspace/services/fileSystemService', () => ({ fileSystemService: {
  getFileInfo: async (path: string) => {
    if (!(path in mocks.changed)) throw new Error('missing')
    return { mtime: new Date(mocks.changed[path]!) }
  },
} }))

const files = (...names: string[]) => names.map(name => ({ name, isFile: true }))
const projectPath = ref('/p')
const fileChanges = shallowRef<object[]>([])
/** 每份文档里有几张牌；没列出来的读不了。 */
let decks: Record<string, number> = {}

async function loadDocument(path: string): Promise<ExportDocumentSnapshot> {
  if (!(path in decks)) throw new Error('unreadable')
  const instances = Array.from({ length: decks[path]! }, (_, index) => ({ id: `c${index}`, name: `牌 ${index}`, data: {} }))
  return { sourcePath: path, resourceRootPath: '/p', sourceFilePath: `/p/${path}`, document: { instances } } as unknown as ExportDocumentSnapshot
}

function start() {
  const visible = ref(true)
  const run = Object.fromEntries(['openCard', 'newCard', 'playtest', 'newTable', 'exportCards', 'importImages', 'market']
    .map(key => [key, vi.fn()])) as unknown as Record<StartActionKey, Mock<(action: StartAction) => unknown>>
  let model!: ReturnType<typeof useWorkbenchStart>
  const wrapper = mount({
    components: { WorkbenchStart },
    setup() { model = useWorkbenchStart({ visible, loadDocument, run }); return { model } },
    template: '<WorkbenchStart project-name="逆时" :overview="model.overview.value" @start="model.select" />',
  }, { global: { stubs: { WorkbenchStartCard: true } } })
  return {
    visible, run, wrapper,
    overview: () => model.overview.value,
    keys: () => model.overview.value?.actions.map(({ key }) => key),
    shown: () => wrapper.find('.workbench-start__card').attributes('aria-label'),
  }
}

enableAutoUnmount(afterEach)
beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  mocks.changed = {}
  decks = {}
  projectPath.value = '/p'
  mocks.project = {
    projectPath, fileChanges, scanProjectEntries: mocks.scan, resolveProjectPath: (path: string) => `/p/${path}`,
    resolvedDictionary: ref(null),
  }
})
afterEach(() => { vi.useRealTimers() })

describe('项目概览', () => {
  it('按项目现状推荐，并说明理由', () => {
    const now = new Date(2026, 0, 20, 12).getTime()
    const ago = (days: number) => now - days * 86_400_000
    const top = (cards: number, facts: Partial<StartFacts> = {}) => startActions({
      cards, documents: cards ? [{ path: 'a.ocdocument', time: ago(0) }] : [], tables: [], objects: [], hasImages: false, now, ...facts,
    }).slice(0, 2).map(({ key, reason, count }) => [key, reason, count].filter(value => value !== undefined).join(' '))
    const table = (days: number) => ({ tables: [{ path: 't.ocstate', time: ago(days) }] })
    const edited = (days: number) => ({ documents: [{ path: 'a.ocdocument', time: ago(days) }] })
    expect(top(0)).toEqual(['newCard first', 'importImages noImages'])
    expect(top(0, { hasImages: true })).toEqual(['newCard useImages', 'importImages illustrate'])
    expect(top(1)).toEqual(['openCard onlyOne', 'newTable noTable 1'])
    expect(top(3)).toEqual(['newTable noTable 3', 'openCard today'])
    expect(top(3, table(2))).toEqual(['playtest changedSinceTable', 'openCard today'])
    expect(top(3, { ...table(2), objects: [{ path: 'o.ocobject/object.json', time: ago(1) }] })[1]).toBe('exportCards changedSinceExport')
    expect(top(3, { ...table(0), ...edited(2) })).toEqual(['openCard daysAgo 2', 'playtest tableReady'])
    expect(top(3, { ...table(0), ...edited(9) })[0]).toBe('openCard idle 9')
    // 读不到时间就不编理由
    expect(top(3, { ...table(0), documents: [{ path: 'a.ocdocument', time: 0 }] })[0]).toBe('openCard')
  })

  it('收藏的紧跟在最推荐的后面，没轮到推荐也列出来；点星星时不重排', async () => {
    mocks.scan.mockResolvedValue(files('a.ocdocument'))
    decks = { 'a.ocdocument': 2 }
    const { keys, wrapper } = start()
    await flushPromises()
    expect(keys()).toEqual(['newTable', 'openCard', 'importImages', 'exportCards'])
    const star = () => wrapper.findAll('.workbench-start__star')[3]!
    await star().trigger('click')
    expect(star().attributes('aria-pressed')).toBe('true')
    expect(keys()?.[3]).toBe('exportCards')
    useAppStateStore().toggleShortcut('market')
    fileChanges.value = [{}]
    await vi.advanceTimersByTimeAsync(1000)
    expect(keys()).toEqual(['newTable', 'exportCards', 'market', 'openCard'])
    for (const key of ['exportCards', 'market']) useAppStateStore().toggleShortcut(key)
  })

  it('数出所有能读的牌，最近改过的文档排前面，隐藏文件夹里的不算；点牌和捷径都能打开', async () => {
    mocks.scan.mockResolvedValue(files('old.ocdocument', 'decks/英雄 v1.2.ocdocument', 'broken.ocdocument', '.opencard/x.ocdocument', 'tables/对战.ocstate'))
    mocks.changed = { '/p/old.ocdocument': 1, '/p/decks/英雄 v1.2.ocdocument': 5, '/p/broken.ocdocument': 9, '/p/tables/对战.ocstate': 3 }
    decks = { 'old.ocdocument': 0, 'decks/英雄 v1.2.ocdocument': 1, '.opencard/x.ocdocument': 9 }
    const { wrapper, run, shown } = start()
    expect(wrapper.findAll('button')).toHaveLength(0)
    await flushPromises()
    expect(wrapper.text()).toContain('app.start.totalInDocuments 2 2')
    while (shown() !== '牌 0') await vi.advanceTimersByTimeAsync(5000)
    await wrapper.find('.workbench-start__card').trigger('click')
    expect(run.openCard).toHaveBeenLastCalledWith({ key: 'openCard', path: 'decks/英雄 v1.2.ocdocument', card: 'c0' })
    await flushPromises()
    const play = wrapper.findAll('.workbench-start__action').find(row => row.text().includes('app.start.playtest 对战'))!
    await play.trigger('click')
    expect(run.playtest).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ key: 'playtest', path: 'tables/对战.ocstate' }))
  })

  it('隔一会儿换一张，每张都轮得到，鼠标停在牌上时不换', async () => {
    mocks.scan.mockResolvedValue(files('a.ocdocument'))
    decks = { 'a.ocdocument': 5 }
    const { wrapper, shown } = start()
    await flushPromises()
    const seen = new Set([shown()])
    for (let turn = 0; turn < 4; turn += 1) {
      await vi.advanceTimersByTimeAsync(5000)
      seen.add(shown())
    }
    expect(seen.size).toBe(5)
    const last = shown()
    await wrapper.find('.workbench-start__stage').trigger('pointerenter')
    await vi.advanceTimersByTimeAsync(20_000)
    expect(shown()).toBe(last)
    await wrapper.find('.workbench-start__stage').trigger('pointerleave')
    await vi.advanceTimersByTimeAsync(5000)
    expect(shown()).not.toBe(last)
  })

  it('连点只执行一次，失败时提示', async () => {
    mocks.scan.mockResolvedValue([])
    const { wrapper, run } = start()
    await flushPromises()
    let fail!: (error: Error) => void
    run.newCard.mockReturnValueOnce(new Promise((_, reject) => { fail = reject }))
    const blank = wrapper.find('.workbench-start__card')
    await blank.trigger('click')
    await blank.trigger('click')
    expect(run.newCard).toHaveBeenCalledOnce()
    fail(new Error('只读'))
    await flushPromises()
    expect(mocks.notify).toHaveBeenCalledOnce()
    await blank.trigger('click')
    expect(run.newCard).toHaveBeenCalledTimes(2)
  })

  it('只在空着时翻文件，文件变了跟着更新，换项目后旧结果不算数', async () => {
    mocks.scan.mockResolvedValue([])
    decks = { 'a.ocdocument': 3 }
    const { visible, keys, shown, wrapper } = start()
    await flushPromises()
    expect(keys()?.[0]).toBe('newCard')
    mocks.scan.mockResolvedValue(files('a.ocdocument'))
    fileChanges.value = [{}]
    await vi.advanceTimersByTimeAsync(1000)
    expect(wrapper.text()).toContain('app.start.total 3')
    decks = { 'a.ocdocument': 2 }
    fileChanges.value = [{}]
    await vi.advanceTimersByTimeAsync(1000)
    expect(wrapper.text()).toContain('app.start.total 2')
    expect(['牌 0', '牌 1']).toContain(shown())

    let finishOld!: (entries: unknown[]) => void
    mocks.scan.mockReturnValueOnce(new Promise(resolve => { finishOld = resolve })).mockResolvedValue([])
    projectPath.value = '/q'
    await nextTick()
    projectPath.value = '/r'
    await flushPromises()
    finishOld(files('a.ocdocument'))
    await flushPromises()
    expect(keys()?.[0]).toBe('newCard')

    visible.value = false
    await nextTick()
    const scans = mocks.scan.mock.calls.length
    fileChanges.value = [{}]
    await vi.advanceTimersByTimeAsync(1000)
    expect(mocks.scan).toHaveBeenCalledTimes(scans)
    expect(keys()).toBeUndefined()
  })
})
