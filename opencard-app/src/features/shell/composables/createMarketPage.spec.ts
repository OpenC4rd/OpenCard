import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { normalizeNodeTail, isNodeTailAction, type OcNodeAction } from '../../../shared/ui/node/node.types'
import { marketPackage } from '../../market/marketTestData'
import { MarketError } from '../../market/services/marketService'
import { createMarketStore } from '../../market/store/marketStore'
import { createMarketPage } from './createMarketPage'
import { useShellNavigation } from './useShellNavigation'
import { useShellProgressTasks } from './useShellProgressTasks'

const mocks = vi.hoisted(() => ({
  market: {} as unknown, stored: {} as Record<string, unknown>, project: {} as Record<string, unknown>,
  prepare: vi.fn(), openPage: vi.fn(), reveal: vi.fn(),
  notices: { notifyAppError: vi.fn(), notifyError: vi.fn(), notifySuccess: vi.fn() },
}))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('../../market/components/MarketPageContent.vue', () => ({ default: {} }))
vi.mock('../../market/components/MarketSubmissionDialog.vue', () => ({ default: {} }))
vi.mock('../../market/store/marketStore', async original => ({
  ...await original<typeof import('../../market/store/marketStore')>(), useMarketStore: () => mocks.market,
}))
vi.mock('../../market/services/marketService', async original => ({
  ...await original<typeof import('../../market/services/marketService')>(),
  marketService: { prepareSubmission: mocks.prepare }, openGitHubPage: mocks.openPage,
}))
vi.mock('../../workspace/store/projectStore', () => ({ useProjectStore: () => mocks.project }))
vi.mock('../../workspace/store/storedResourcePackageStore', () => ({ useStoredResourcePackageStore: () => mocks.stored }))
vi.mock('../../workspace/services/fileSystemService', () => ({ fileSystemService: { revealInFileManager: mocks.reveal } }))
vi.mock('../../notifications/titlebarNotices', () => mocks.notices)

const theme = marketPackage('theme', [{ version: '1.1.0' }])
const mine = { path: '/packages/theme.ocpack', title: 'Theme', coordinate: 'alice/theme@1.0.0', fingerprint: 'x' }
const repositories = ref<string[]>([])
const projectPath = ref('')
const service = { fetchIndex: vi.fn(), downloadVersion: vi.fn() }
const install = vi.fn()
const removePackage = vi.fn()
const openSetting = vi.fn()
let page: ReturnType<typeof createMarketPage>

const lists = () => page.sidebar.value[0]!.lists
const props = () => page.contentProps.value as Record<string, any>

beforeEach(async () => {
  vi.resetAllMocks()
  repositories.value = ['OpenC4rd/packages', 'club/market']
  projectPath.value = '/project'
  service.fetchIndex.mockImplementation(async (repository: string) => {
    if (repository === 'club/market') throw new MarketError('offline')
    return [theme]
  })
  mocks.market = createMarketStore({ repositories, service })
  mocks.stored = {
    packs: ref([mine]), load: vi.fn(async () => undefined), findPackage: () => mine, removePackage,
    pickSourceFile: vi.fn(async () => '/picked.ocpack'),
  }
  mocks.project = {
    projectPath, projectResourcePackageFiles: ref([]), projectResourcePackages: ref(new Map()), installResourcePackageFile: install,
  }
  useShellNavigation().selectSpace('welcome')
  mount(defineComponent({ setup() {
    page = createMarketPage({ openSetting })
    return () => h('div')
  } }))
  expect(service.fetchIndex).not.toHaveBeenCalled()
  useShellNavigation().selectSpace('market')
  await flushPromises()
})

describe('createMarketPage', () => {
  it('lists sources with counts, failures and a way to the setting', async () => {
    const items = lists()[0]!.content!.data.items
    expect(items.get('all')!.tail).toBe('1')
    expect(items.get('OpenC4rd/packages')).toMatchObject({ label: 'market.official', tail: ['1'] })
    expect(items.get('club/market')).toMatchObject({ label: 'club/market', tail: [{ tone: 'danger', label: 'market.errors.offline' }] })
    lists()[0]!.content!.onSelectionChange!({ triggerKey: 'club/market', selectedKeys: ['club/market'] })
    expect(props()).toMatchObject({ packages: [], error: 'offline' })
    repositories.value = ['OpenC4rd/packages']
    await nextTick()
    expect(props().packages).toEqual([theme])
    page.sidebar.value[0]!.onAction!(page.sidebar.value[0]!.headButtons![0]!.key)
    expect(openSetting).toHaveBeenCalledWith('market.repositories')
  })

  it('shows an update for a stored package and removes it only after confirmation', async () => {
    const list = lists()[1]!.content!
    const tail = normalizeNodeTail(list.data.items.get(mine.path)!.tail)
    expect(tail).toContainEqual(expect.objectContaining({ type: 'badge', label: 'market.updateAvailable' }))
    const remove = tail.filter(isNodeTailAction).pop()!
    list.onAction!({ key: mine.path, actionKey: remove.key, source: 'inline' })
    expect(removePackage).not.toHaveBeenCalled()
    list.onAction!({ key: mine.path, actionKey: (remove.children as OcNodeAction[])[0]!.key, source: 'inline' })
    expect(removePackage).toHaveBeenCalledWith(mine.path)
  })

  it('downloads before installing, into the project open at the click', async () => {
    let finish!: (value: unknown) => void
    service.downloadVersion.mockReturnValue(new Promise(resolve => { finish = resolve }))
    props().onInstall(theme.latest)
    props().onInstall(theme.latest)
    await nextTick()
    const key = `market:${theme.latest.fingerprint}`
    expect(useShellProgressTasks().tasks.value.map(task => task.key)).toContain(key)
    projectPath.value = '/other'
    finish(mine)
    await flushPromises()
    expect(install.mock.calls).toEqual([[mine.path, '/project']])
    expect(mocks.notices.notifySuccess).toHaveBeenCalled()
    expect(useShellProgressTasks().tasks.value.map(task => task.key)).not.toContain(key)
  })

  it('reveals the attachment and opens the form, or only explains when there is none', async () => {
    const submit = () => page.header.value!.onAction!('market.submit')
    mocks.prepare.mockResolvedValueOnce({ coordinate: 'a/b@1.0.0', pageUrl: 'https://github.com/x', attachmentPath: '/b.zip' })
    submit()
    await flushPromises()
    expect(mocks.prepare).toHaveBeenCalledWith('/picked.ocpack', 'OpenC4rd/packages')
    expect(mocks.reveal).toHaveBeenCalledWith('/b.zip')
    expect(mocks.openPage).toHaveBeenCalledWith('https://github.com/x')
    expect(page.overlayProps!.value.open).toBe(true)
    mocks.prepare.mockResolvedValueOnce({ coordinate: 'a/b@1.0.0', pageUrl: 'https://github.com/x', attachmentPath: null })
    submit()
    await flushPromises()
    expect(mocks.openPage).toHaveBeenCalledTimes(1)
    mocks.prepare.mockRejectedValueOnce(new MarketError('published'))
    submit()
    await flushPromises()
    expect(mocks.notices.notifyError).toHaveBeenCalledWith('market.errors.published')
  })
})
