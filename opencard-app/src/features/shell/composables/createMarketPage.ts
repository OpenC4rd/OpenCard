/** 集市空间：侧栏是来源和已下载的素材包，内容区是货架和整页详情。集市只在打开这一页时读取。 */
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { describeError } from '../../../shared/model/error'
import type { OcNode, OcNodeActionEvent, OcNodeCollection, OcNodeSelectionEvent } from '../../../shared/ui/node/node.types'
import { publishAppOutput } from '../../logging/appOutput'
import MarketPageContent from '../../market/components/MarketPageContent.vue'
import MarketSubmissionDialog from '../../market/components/MarketSubmissionDialog.vue'
import type { MarketVersion } from '../../market/model/marketIndex'
import { OFFICIAL_MARKET_REPOSITORY } from '../../market/model/marketRepository'
import { MarketError, marketService, openGitHubPage, type MarketSubmission } from '../../market/services/marketService'
import { useMarketStore } from '../../market/store/marketStore'
import { notifyAppError, notifyError, notifySuccess } from '../../notifications/titlebarNotices'
import type { AppSettingKey } from '../../settings/model/appSettings'
import { formatPackageCoordinate } from '../../workspace/model/packageCoordinate'
import type { StoredResourcePackage } from '../../workspace/model/storedResourcePackage'
import { fileSystemService } from '../../workspace/services/fileSystemService'
import { useProjectStore } from '../../workspace/store/projectStore'
import { useStoredResourcePackageStore } from '../../workspace/store/storedResourcePackageStore'
import type { SpacePage } from '../spacePage'
import { useShellNavigation } from './useShellNavigation'
import { useShellProgressTasks } from './useShellProgressTasks'

/** 仓库名一定带斜杠，不会和它撞。 */
const ALL_SOURCES_KEY = 'all'
const MANAGE_ACTION_KEY = 'market.manage'
const REFRESH_ACTION_KEY = 'market.refresh'
const SUBMIT_ACTION_KEY = 'market.submit'
const REMOVE_ACTION_KEY = 'market.remove'
const CONFIRM_REMOVE_ACTION_KEY = 'market.confirm-remove'

export function createMarketPage(options: { openSetting: (key: AppSettingKey) => void }) {
  const { t } = useI18n()
  const { isMarket } = useShellNavigation()
  const market = useMarketStore()
  const stored = useStoredResourcePackageStore()
  const project = useProjectStore()
  const progressTasks = useShellProgressTasks()

  const requestedSource = ref(ALL_SOURCES_KEY)
  /** 来源可能刚从设置里删掉。 */
  const source = computed(() => (market.repositories.value.includes(requestedSource.value) ? requestedSource.value : ALL_SOURCES_KEY))
  const query = ref('')
  const selection = ref({ key: '', version: '' })
  const installing = ref<readonly string[]>([])
  const submission = shallowRef<MarketSubmission | null>(null)
  const submissionOpen = ref(false)
  const submitting = ref(false)

  const markets = computed(() => (source.value === ALL_SOURCES_KEY
    ? market.markets.value : market.markets.value.filter(({ repository }) => repository === source.value)))
  const packages = computed(() => markets.value.flatMap(state => state.packages)
    .sort((left, right) => right.latest.publishedAt.localeCompare(left.latest.publishedAt)))

  function reportFailure(message: string, cause: unknown): void {
    const text = cause instanceof MarketError ? t(`market.errors.${cause.code}`) : message
    notifyError(text)
    publishAppOutput({ severity: 'error', message: text, detail: describeError(cause) })
  }

  async function refresh(force: boolean): Promise<void> {
    await Promise.all([
      market.load(force),
      stored.load().catch(cause => reportFailure(t('projectTemplates.errors.resourcePackageLibraryUnavailable'), cause)),
    ])
  }
  watch([isMarket, market.repositories], ([active]) => { if (active) void refresh(false) }, { immediate: true })

  watch(() => [...market.downloads], (current, previous = []) => {
    for (const [key] of previous) if (!market.downloads.has(key)) progressTasks.removeTask(`market:${key}`)
    for (const [key, { version, progress }] of current) {
      progressTasks.setTask({ key: `market:${key}`, title: t('market.downloading', { name: version.title }), progress })
    }
  })

  // ---- 下载、装进项目、移除 ----
  async function download(version: MarketVersion): Promise<StoredResourcePackage | null> {
    try {
      return await market.download(version)
    } catch (cause) {
      reportFailure(t('market.errors.download', { name: version.title }), cause)
      return null
    }
  }

  async function install(version: MarketVersion): Promise<void> {
    // 下载期间可能换了项目，装进点下去时的那一个
    const root = project.projectPath.value
    if (!root || installing.value.includes(version.fingerprint)) return
    installing.value = [...installing.value, version.fingerprint]
    try {
      const pack = await download(version)
      if (!pack) return
      await project.installResourcePackageFile(pack.path, root)
      notifySuccess(t('packageManager.added', { name: version.title }))
    } catch (error) {
      notifyAppError('OC-E3016', { path: version.coordinate, error })
    } finally {
      installing.value = installing.value.filter(fingerprint => fingerprint !== version.fingerprint)
    }
  }

  async function removeStored(path: string): Promise<void> {
    try { await stored.removePackage(path) }
    catch (cause) { reportFailure(t('projectTemplates.errors.resourcePackageRemoveFailed'), cause) }
  }

  // ---- 投稿 ----
  async function openPage(url: string): Promise<void> {
    try { await openGitHubPage(url) }
    catch (cause) { reportFailure(t('market.errors.openPage'), cause) }
  }
  async function revealAttachment(): Promise<void> {
    const path = submission.value?.attachmentPath
    if (!path) return
    try { await fileSystemService.revealInFileManager(path) }
    catch (error) { notifyAppError('OC-E2004', { path, error }) }
  }

  async function submit(path?: string): Promise<void> {
    if (submitting.value) return
    submitting.value = true
    try {
      const sourcePath = path ?? await stored.pickSourceFile(t('projectTemplates.dialogs.chooseResourcePackage'))
      if (!sourcePath) return
      const repository = source.value === ALL_SOURCES_KEY ? OFFICIAL_MARKET_REPOSITORY : source.value
      submission.value = await marketService.prepareSubmission(sourcePath, repository)
      submissionOpen.value = true
      if (!submission.value.attachmentPath) return
      await revealAttachment()
      await openPage(submission.value.pageUrl)
    } catch (cause) {
      reportFailure(t('market.errors.submission'), cause)
    } finally {
      submitting.value = false
    }
  }

  // ---- 侧栏 ----
  function sourceLabel(repository: string): string {
    return repository === OFFICIAL_MARKET_REPOSITORY ? t('market.official') : repository
  }
  const sourceTree = computed<OcNodeCollection>(() => {
    const items = new Map<string, OcNode>([[ALL_SOURCES_KEY, {
      label: t('market.all'), visual: { type: 'icon', icon: 'mdiViewGridOutline' },
      tail: market.markets.value.some(({ loadedAt }) => loadedAt !== null) ? String(market.packages.value.length) : [],
    }]])
    for (const { repository, packages: { length }, loadedAt, error } of market.markets.value) {
      items.set(repository, {
        label: sourceLabel(repository),
        visual: { type: 'icon', icon: 'mdiStorefront' },
        tail: [
          ...(error ? [{
            type: 'badge' as const, icon: 'mdiAlertCircleOutline' as const, tone: 'danger' as const, label: t(`market.errors.${error}`),
          }] : []),
          ...(loadedAt !== null ? [String(length)] : []),
        ],
      })
    }
    return { rootKeys: [...items.keys()], items, children: new Map() }
  })
  const storedTree = computed<OcNodeCollection>(() => ({
    rootKeys: stored.packs.value.map(({ path }) => path),
    items: new Map(stored.packs.value.map(({ path, title, coordinate }): [string, OcNode] => {
      const update = market.findUpdate(coordinate)
      return [path, {
        label: title,
        visual: { type: 'icon', icon: 'mdiPackageVariantClosed' },
        tail: [
          coordinate,
          ...(update ? [{
            type: 'badge' as const, icon: 'mdiArrowUpBoldCircleOutline' as const, tone: 'accent' as const,
            label: t('market.updateAvailable', { version: update.version }),
          }] : []),
          { key: SUBMIT_ACTION_KEY, title: t('market.submit'), icon: 'mdiUpload', disabled: submitting.value },
          {
            key: REMOVE_ACTION_KEY, title: t('packageManager.remove'), icon: 'mdiTrashCanOutline',
            children: [{
              key: CONFIRM_REMOVE_ACTION_KEY, title: t('market.confirmRemove', { name: title }),
              icon: 'mdiTrashCanOutline', iconTone: 'danger',
            }],
          },
        ],
      }]
    })),
    children: new Map(),
  }))

  function selectSource({ selectedKeys: [key] }: OcNodeSelectionEvent): void {
    if (!key) return
    requestedSource.value = key
    // 换来源就是想看那边的货架
    selection.value = { key: '', version: '' }
  }
  /** 在集市里找到这个包；集市里没有就不动。 */
  function showStored({ triggerKey }: OcNodeSelectionEvent): void {
    const coordinate = stored.findPackage(triggerKey)?.coordinate
    const found = market.packages.value.find(({ identity }) => coordinate?.startsWith(`${identity}@`))
    if (!found) return
    requestedSource.value = ALL_SOURCES_KEY
    query.value = ''
    selection.value = { key: found.key, version: '' }
  }
  function handleStoredAction({ key, actionKey }: OcNodeActionEvent): void {
    if (actionKey === SUBMIT_ACTION_KEY) void submit(key)
    else if (actionKey === CONFIRM_REMOVE_ACTION_KEY) void removeStored(key)
  }

  const page: SpacePage = {
    key: 'market',
    navigation: { key: 'market', icon: 'mdiStorefront', labelKey: 'app.shell.space.market', railGroup: 'secondary' },
    content: MarketPageContent,
    contentProps: computed(() => ({
      packages: packages.value,
      loading: markets.value.some(({ loading }) => loading),
      error: markets.value.find(({ error }) => error)?.error ?? null,
      query: query.value,
      selectedKey: selection.value.key,
      selectedVersion: selection.value.version,
      storedPackages: stored.packs.value,
      downloads: market.downloads,
      installing: installing.value,
      project: project.projectPath.value ? {
        fingerprints: project.projectResourcePackageFiles.value.map(({ fingerprint }) => fingerprint),
        coordinates: [...project.projectResourcePackages.value.values()].map(({ coordinate }) => formatPackageCoordinate(coordinate)),
      } : null,
      'onUpdate:query': (value: string) => { query.value = value },
      onSelect: (key: string, version: string) => { selection.value = { key, version } },
      onRetry: () => { void refresh(true) },
      onOpenPage: openPage,
      onDownload: (version: MarketVersion) => { void download(version) },
      onInstall: install,
    })),
    sidebar: computed(() => [{
      key: 'market',
      title: t('app.shell.space.market'),
      icon: 'mdiStorefront',
      headButtons: [{ key: MANAGE_ACTION_KEY, icon: 'mdiCogOutline', title: t('market.manageSources') }],
      onAction: (key: string) => { if (key === MANAGE_ACTION_KEY) options.openSetting('market.repositories') },
      lists: [{
        key: 'market-sources',
        title: t('market.sources'),
        placeholder: '',
        actions: [],
        content: {
          type: 'tree', data: sourceTree.value, selectedKeys: [source.value], role: 'listbox', selectionMode: 'single',
          onSelectionChange: selectSource,
        },
      }, {
        key: 'market-stored',
        title: t('market.stored'),
        placeholder: t('market.storedEmpty'),
        actions: [],
        content: {
          type: 'tree', data: storedTree.value, selectedKeys: [], role: 'listbox', selectionMode: 'single',
          onSelectionChange: showStored, onAction: handleStoredAction,
        },
      }],
    }]),
    header: computed(() => ({
      title: t('app.shell.space.market'),
      titleLoading: false,
      icon: 'mdiStorefront',
      subtitle: source.value === ALL_SOURCES_KEY ? undefined : sourceLabel(source.value),
      actions: [
        {
          key: REFRESH_ACTION_KEY, icon: 'mdiRefresh', title: t('market.refresh'),
          disabled: market.markets.value.some(({ loading }) => loading),
        },
        { key: SUBMIT_ACTION_KEY, icon: 'mdiUpload', title: t('market.submit'), disabled: submitting.value },
      ],
      onAction: (key: string) => {
        if (key === REFRESH_ACTION_KEY) void refresh(true)
        else if (key === SUBMIT_ACTION_KEY) void submit()
      },
    })),
    overlays: MarketSubmissionDialog,
    overlayProps: computed(() => ({
      open: submissionOpen.value,
      submission: submission.value,
      onClose: () => { submissionOpen.value = false },
      onReveal: revealAttachment,
      onOpenPage: () => { if (submission.value) void openPage(submission.value.pageUrl) },
    })),
  }
  return page
}
