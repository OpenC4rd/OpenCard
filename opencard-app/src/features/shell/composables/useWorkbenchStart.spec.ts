import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref, shallowRef } from 'vue'
import type { ExportDocumentSnapshot } from '../../exporting/exportTask'
import { useAppStateStore } from '../../app-state/store/appStateStore'
import OcActionButton from '../../../components/standard/OcActionButton.vue'
import WorkbenchStart from '../components/WorkbenchStart.vue'
import { useWorkbenchStart } from './useWorkbenchStart'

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
  const openedPath = ref<string | null>(null)
  const run = { openCard: vi.fn(), openFile: vi.fn(), createFile: vi.fn() }
  let model!: ReturnType<typeof useWorkbenchStart>
  const wrapper = mount({
    components: { WorkbenchStart },
    setup() { model = useWorkbenchStart({ visible, openedPath, loadDocument, ...run }); return { model } },
    template: `<WorkbenchStart project-name="逆时" :overview="model.overview.value" @open-card="model.openCard"
      @open-file="model.openFile" @create-file="model.createFile" @forget-file="model.forgetFile" />`,
  }, { global: { stubs: { WorkbenchStartCard: true } } })
  return {
    visible, openedPath, run, wrapper,
    overview: () => model.overview.value,
    counts: () => wrapper.findAll('.workbench-start__counts > span').map(count => count.attributes('aria-label')),
    recent: () => wrapper.findAll('.workbench-start__recent').map(row => row.find('.oc-row').attributes('data-tooltip')),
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
    getRelativeProjectPath: (path: string) => path.replace(/^\/p\//, ''),
    resolvedDictionary: ref(null),
  }
})
afterEach(() => {
  vi.useRealTimers()
  useAppStateStore().updateProjects({ workspaces: {} })
})

describe('项目概览', () => {
  it('数出所有能读的牌，隐藏文件夹里的不算；点牌打开它，继续编辑打开最近改过的文档', async () => {
    mocks.scan.mockResolvedValue(files('old.ocdocument', 'decks/英雄 v1.2.ocdocument', 'broken.ocdocument', '.opencard/x.ocdocument'))
    mocks.changed = { '/p/old.ocdocument': 1, '/p/decks/英雄 v1.2.ocdocument': 5, '/p/broken.ocdocument': 9 }
    decks = { 'old.ocdocument': 0, 'decks/英雄 v1.2.ocdocument': 1, '.opencard/x.ocdocument': 9 }
    const { wrapper, run, shown, counts } = start()
    expect(wrapper.findAll('button')).toHaveLength(0)
    await flushPromises()
    expect(counts()).toEqual(['app.start.documents 2', 'app.start.cards 2'])
    while (shown() !== '牌 0') await vi.advanceTimersByTimeAsync(5000)
    await wrapper.find('.workbench-start__card').trigger('click')
    expect(run.openCard).toHaveBeenLastCalledWith('decks/英雄 v1.2.ocdocument', 'c0')
    await flushPromises()
    await wrapper.findAll('.oc-row').find(row => row.text() === 'app.start.continue 英雄 v1.2')!.trigger('click')
    expect(run.openFile).toHaveBeenCalledExactlyOnceWith('decks/英雄 v1.2.ocdocument')
  })

  it('最近按打开顺序排列，不在了的不列；可以移除，更多时先收起', async () => {
    const names = ['a.md', 'b.md', 'c.md', 'd.md', 'e.md', 'art/f.png']
    mocks.scan.mockResolvedValue(files(...names))
    const { wrapper, run, openedPath, recent } = start()
    await flushPromises()
    expect(wrapper.text()).not.toContain('app.start.recent')
    for (const name of [...names, 'gone.md', 'b.md']) { openedPath.value = `/p/${name}`; await nextTick() }
    expect(recent()).toEqual(['b.md', 'art/f.png', 'e.md', 'd.md', 'c.md'])
    await wrapper.findAll('.workbench-start__forget')[1]!.trigger('click')
    expect(recent()).toEqual(['b.md', 'e.md', 'd.md', 'c.md', 'a.md'])
    expect(wrapper.find('.workbench-start__more').exists()).toBe(false)
    openedPath.value = '/p/art/f.png'
    await nextTick()
    await wrapper.find('.workbench-start__more').trigger('click')
    expect(recent()).toHaveLength(6)
    await wrapper.find('.workbench-start__recent .oc-row').trigger('click')
    expect(run.openFile).toHaveBeenCalledExactlyOnceWith('art/f.png')
  })

  it('新建文件从菜单里选种类', async () => {
    mocks.scan.mockResolvedValue([])
    const { wrapper, run } = start()
    await flushPromises()
    wrapper.findComponent(OcActionButton).vm.$emit('select', { key: 'project.new-file.ocstate' })
    expect(run.createFile).toHaveBeenCalledExactlyOnceWith('ocstate')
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
    run.createFile.mockReturnValueOnce(new Promise((_, reject) => { fail = reject }))
    const blank = wrapper.find('.workbench-start__card')
    await blank.trigger('click')
    await blank.trigger('click')
    expect(run.createFile).toHaveBeenCalledOnce()
    fail(new Error('只读'))
    await flushPromises()
    expect(mocks.notify).toHaveBeenCalledOnce()
    await blank.trigger('click')
    expect(run.createFile).toHaveBeenCalledTimes(2)
  })

  it('只在空着时翻文件，文件变了跟着更新，换项目后旧结果不算数', async () => {
    mocks.scan.mockResolvedValue([])
    decks = { 'a.ocdocument': 3 }
    const { visible, overview, shown, counts } = start()
    await flushPromises()
    expect(counts()).toEqual(['app.start.documents 0', 'app.start.cards 0'])
    mocks.scan.mockResolvedValue(files('a.ocdocument'))
    fileChanges.value = [{}]
    await vi.advanceTimersByTimeAsync(1000)
    expect(counts()[1]).toBe('app.start.cards 3')
    decks = { 'a.ocdocument': 2 }
    fileChanges.value = [{}]
    await vi.advanceTimersByTimeAsync(1000)
    expect(counts()[1]).toBe('app.start.cards 2')
    expect(['牌 0', '牌 1']).toContain(shown())

    let finishOld!: (entries: unknown[]) => void
    mocks.scan.mockReturnValueOnce(new Promise(resolve => { finishOld = resolve })).mockResolvedValue([])
    projectPath.value = '/q'
    await nextTick()
    projectPath.value = '/r'
    await flushPromises()
    finishOld(files('a.ocdocument'))
    await flushPromises()
    expect(counts()).toEqual(['app.start.documents 0', 'app.start.cards 0'])

    visible.value = false
    await nextTick()
    const scans = mocks.scan.mock.calls.length
    fileChanges.value = [{}]
    await vi.advanceTimersByTimeAsync(1000)
    expect(mocks.scan).toHaveBeenCalledTimes(scans)
    expect(overview()).toBeNull()
  })
})
