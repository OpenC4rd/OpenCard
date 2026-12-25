/**
 * 工作台没有打开任何编辑器时的项目概览：做了哪些牌，和按项目现状推荐的捷径。
 */
import { computed, onUnmounted, shallowRef, watch, type Ref } from 'vue'
import type { CardInstanceRecord } from '../../../entities/card/model'
import { getPathBasename, normalizePath } from '../../../shared/model/filePath'
import { useAppStateStore } from '../../app-state/store/appStateStore'
import { objectInstances } from '../../exporting/exportObjects'
import type { ExportDocumentSnapshot } from '../../exporting/exportTask'
import { notifyAppError } from '../../notifications/titlebarNotices'
import { fileSystemService } from '../../workspace/services/fileSystemService'
import { COVER_IMAGE_EXTENSIONS } from '../../workspace/model/projectCover'
import { useProjectStore } from '../../workspace/store/projectStore'

/** 文件监听会接连报好几次，攒一下再重新翻。 */
const REFRESH_DELAY_MS = 300
const DAY_MS = 86_400_000
/** 这么多天没动，就提醒接着做。 */
const IDLE_DAYS = 7
/** 列出几条捷径；收藏得更多时都列出来。 */
const MAX_ACTIONS = 4
const IMAGE = new RegExp(`\\.(${COVER_IMAGE_EXTENSIONS.join('|')})$`, 'i')

export type StartActionKey = 'openCard' | 'newCard' | 'playtest' | 'newTable' | 'exportCards' | 'importImages' | 'market'
export type StartAction = {
  key: StartActionKey
  /** 用到的文件，相对项目根。 */
  path?: string
  /** 要选中的牌；不写就是母版。 */
  card?: string
  /** 为什么推荐，是 `app.start.reasons` 里的键。 */
  reason?: string
  /** 理由里的数字。 */
  count?: number
}
export type StartCard = {
  key: string
  source: ExportDocumentSnapshot
  /** null 是没有卡牌的文档，它自己就是一张牌。 */
  instance: CardInstanceRecord | null
}
export type StartOverview = {
  /** 最近改过的文档排在前面。 */
  cards: readonly StartCard[]
  documents: number
  /** 第一项是主推的。 */
  actions: readonly StartAction[]
}

type DatedFile = { path: string; time: number }
/** 推荐只看这些；各组文件都是最近改过的在前，读不到时间的记 0。 */
export type StartFacts = {
  cards: number
  documents: readonly DatedFile[]
  tables: readonly DatedFile[]
  objects: readonly DatedFile[]
  hasImages: boolean
  now: number
}

/** 从上到下一条条看，排在前面的更值得做；同一个捷径只取第一条成立的理由。 */
export function startActions(facts: StartFacts, starred: readonly string[] = []): StartAction[] {
  const { cards: count, documents: [document], tables: [table], objects: [object], hasImages } = facts
  const midnight = (time: number): number => new Date(time).setHours(0, 0, 0, 0)
  const days = document?.time ? Math.round((midnight(facts.now) - midnight(document.time)) / DAY_MS) : null
  const changedAfter = (file?: DatedFile): boolean => Boolean(file?.time && document && document.time > file.time)
  const edit = { key: 'openCard', path: document?.path } as const
  const play = { key: 'playtest', path: table?.path } as const
  const rules: [when: unknown, action: StartAction][] = count && document ? [
    [count === 1, { ...edit, reason: 'onlyOne' }],
    [!table, { key: 'newTable', path: document.path, reason: 'noTable', count }],
    [days !== null && days >= IDLE_DAYS, { ...edit, reason: 'idle', count: days ?? 0 }],
    [changedAfter(table), { ...play, reason: 'changedSinceTable' }],
    [changedAfter(object), { key: 'exportCards', reason: 'changedSinceExport' }],
    [days !== null && days > 0, { ...edit, reason: 'daysAgo', count: days ?? 0 }],
    [true, { ...edit, reason: days === null ? undefined : 'today' }],
    [table, { ...play, reason: 'tableReady' }],
    [!hasImages, { key: 'importImages', reason: 'noImages' }],
    [true, { key: 'exportCards', reason: 'exportable', count }],
    [true, { key: 'newCard', reason: 'another' }],
    [true, { key: 'importImages', reason: 'illustrate' }],
    [true, { key: 'market', reason: 'findAssets' }],
  ] : [
    [true, { key: 'newCard', reason: hasImages ? 'useImages' : 'first' }],
    [true, { key: 'importImages', reason: hasImages ? 'illustrate' : 'noImages' }],
    [true, { key: 'market', reason: 'findAssets' }],
  ]
  const actions = new Map<StartActionKey, StartAction>()
  for (const [when, action] of rules) if (when && !actions.has(action.key)) actions.set(action.key, action)
  // 最该做的永远在第一条，收藏的紧跟着
  const [first, ...others] = actions.values()
  const isStarred = ({ key }: StartAction): boolean => starred.includes(key)
  const favorites = others.filter(isStarred)
  return [first!, ...favorites, ...others.filter(action => !isStarred(action))].slice(0, Math.max(MAX_ACTIONS, favorites.length + 1))
}

export function useWorkbenchStart(options: {
  /** 正看着空的工作台；只有这时才去翻项目里的文件。 */
  visible: Readonly<Ref<boolean>>
  loadDocument: (relativePath: string) => Promise<ExportDocumentSnapshot>
  run: Record<StartActionKey, (action: StartAction) => unknown>
}) {
  const project = useProjectStore()
  const appState = useAppStateStore()
  /** 还没翻完时是 null，免得先显示空项目又跳成有牌的样子。 */
  const overview = shallowRef<StartOverview | null>(null)
  let scan: AbortController | undefined
  let timer: ReturnType<typeof setTimeout> | undefined

  function stop(): void {
    clearTimeout(timer)
    scan?.abort()
  }

  /** 最近改过的在前；读不到时间的排最后。 */
  async function byLatest(paths: readonly string[]): Promise<DatedFile[]> {
    const dated = await Promise.all(paths.map(async path => ({
      path, time: (await fileSystemService.getFileInfo(project.resolveProjectPath(path)).catch(() => null))?.mtime?.getTime() ?? 0,
    })))
    return dated.sort((a, b) => b.time - a.time)
  }

  /** 读不懂的文档不算，打开它时编辑器自己会说明。 */
  async function cardsOf(path: string): Promise<StartCard[]> {
    try {
      const source = await options.loadDocument(path)
      return objectInstances(source.document).map(instance => ({ key: `${path}#${instance?.id ?? ''}`, source, instance }))
    } catch { return [] }
  }

  async function refresh(): Promise<void> {
    stop()
    const { signal } = scan = new AbortController()
    try {
      const files = (await project.scanProjectEntries(signal)).filter(entry => entry.isFile)
        .map(({ name }) => normalizePath(name)).filter(path => !/(^|\/)\./.test(path)).sort()
      const find = (suffix: RegExp) => byLatest(files.filter(path => suffix.test(path)))
      const [found, tables, objects] = await Promise.all([
        find(/\.ocdocument$/i), find(/\.ocstate$/i), find(/\.ocobject\/object\.json$/i),
      ])
      const decks = (await Promise.all(found.map(({ path }) => cardsOf(path)))).filter(cards => cards.length)
      const cards = decks.flat()
      const readable = new Set(cards.map(({ source }) => source.sourcePath))
      const facts: StartFacts = {
        cards: cards.length, documents: found.filter(({ path }) => readable.has(path)), tables, objects,
        hasImages: files.some(path => IMAGE.test(path)), now: Date.now(),
      }
      // 收藏变了不马上重排，免得行从鼠标底下跑掉
      if (!signal.aborted) {
        overview.value = { cards, documents: decks.length, actions: startActions(facts, appState.state.value.shortcuts) }
      }
    } catch (error) {
      if (signal.aborted) return
      notifyAppError('OC-E2001', { path: project.projectPath.value, error })
      overview.value = { cards: [], documents: 0, actions: startActions({
        cards: 0, documents: [], tables: [], objects: [], hasImages: false, now: Date.now(),
      }) }
    }
  }

  watch([options.visible, project.projectPath], ([visible, path]) => {
    stop()
    overview.value = null
    if (visible && path) void refresh()
  }, { immediate: true })
  watch(project.fileChanges, () => {
    if (!options.visible.value || !project.projectPath.value) return
    clearTimeout(timer)
    timer = setTimeout(() => { void refresh() }, REFRESH_DELAY_MS)
  })
  onUnmounted(stop)

  /** 上一个还没做完时不理会，连点不会新建两份。 */
  let running = false
  async function select(action: StartAction): Promise<void> {
    if (running) return
    running = true
    try { await options.run[action.key](action) }
    catch (error) { notifyAppError('OC-E2003', { ...action, error }) }
    finally { running = false }
  }

  return { overview: computed(() => overview.value), select }
}

/** 显示用的文件名，不带文件夹和扩展名。 */
export const startFileName = (path: string): string => getPathBasename(path).replace(/\.[^.]+$/, '')
