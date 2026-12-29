/**
 * 工作台没有打开任何编辑器时的项目概览：做了哪些牌，接着上次的做，和最近打开的文件。
 */
import { computed, onUnmounted, shallowRef, watch, type Ref } from 'vue'
import type { CardInstanceRecord } from '../../../entities/card/model'
import { getPathBasename, normalizePath } from '../../../shared/model/filePath'
import { findProjectWorkspaceState, updateProjectWorkspaceState } from '../../app-state/model/workspaceState'
import { useAppStateStore } from '../../app-state/store/appStateStore'
import { objectInstances } from '../../exporting/exportObjects'
import type { ExportDocumentSnapshot } from '../../exporting/exportTask'
import { notifyAppError } from '../../notifications/titlebarNotices'
import { fileSystemService } from '../../workspace/services/fileSystemService'
import { useProjectStore } from '../../workspace/store/projectStore'
import type { ProjectNewEntryKind } from '../shellSidebarConfig'

/** 文件监听会接连报好几次，攒一下再重新翻。 */
const REFRESH_DELAY_MS = 300

export type StartCard = {
  key: string
  source: ExportDocumentSnapshot
  /** null 是没有卡牌的文档，它自己就是一张牌。 */
  instance: CardInstanceRecord | null
}
/** 文件路径都相对项目根。 */
export type StartOverview = {
  cards: readonly StartCard[]
  documents: number
  /** 最近改过的卡牌文档；还没有时不写。 */
  latest?: string
  /** 最近打开过、现在还在的文件，刚打开的在前。 */
  recent: readonly string[]
}

export function useWorkbenchStart(options: {
  /** 正看着空的工作台；只有这时才去翻项目里的文件。 */
  visible: Readonly<Ref<boolean>>
  /** 正在编辑的文件，绝对路径；换一个就记进最近。只是预览的不算。 */
  openedPath: Readonly<Ref<string | null>>
  loadDocument: (relativePath: string) => Promise<ExportDocumentSnapshot>
  openCard: (path: string, card?: string) => unknown
  openFile: (path: string) => unknown
  createFile: (kind: ProjectNewEntryKind) => unknown
}) {
  const project = useProjectStore()
  const appState = useAppStateStore()
  /** 还没翻完时是 null，免得先显示空项目又跳成有牌的样子。 */
  const found = shallowRef<Omit<StartOverview, 'recent'> & { files: ReadonlySet<string> } | null>(null)
  const overview = computed<StartOverview | null>(() => {
    if (!found.value) return null
    const { files, ...rest } = found.value
    const recent = findProjectWorkspaceState(appState.state.value.projects.workspaces, project.projectPath.value)?.recentFiles
    return { ...rest, recent: (recent ?? []).filter(path => files.has(path)) }
  })
  let scan: AbortController | undefined
  let timer: ReturnType<typeof setTimeout> | undefined

  function stop(): void {
    clearTimeout(timer)
    scan?.abort()
  }

  /** 最近改过的在前；读不到时间的排最后。 */
  async function byLatest(paths: readonly string[]): Promise<string[]> {
    const dated = await Promise.all(paths.map(async path => ({
      path, time: (await fileSystemService.getFileInfo(project.resolveProjectPath(path)).catch(() => null))?.mtime?.getTime() ?? 0,
    })))
    return dated.sort((a, b) => b.time - a.time).map(({ path }) => path)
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
      const entries = (await project.scanProjectEntries(signal)).map(({ name, isFile }) => ({ path: normalizePath(name), isFile }))
      const documents = await byLatest(entries.filter(({ path, isFile }) => isFile && /\.ocdocument$/i.test(path) && !/(^|\/)\./.test(path))
        .map(({ path }) => path).sort())
      const decks = (await Promise.all(documents.map(cardsOf))).filter(cards => cards.length)
      // 图标集这类编辑器打开的是文件夹，所以文件夹也算
      if (!signal.aborted) {
        found.value = {
          cards: decks.flat(), documents: decks.length, latest: decks[0]?.[0]?.source.sourcePath,
          files: new Set(entries.map(({ path }) => path)),
        }
      }
    } catch (error) {
      if (signal.aborted) return
      notifyAppError('OC-E2001', { path: project.projectPath.value, error })
      found.value = { cards: [], documents: 0, files: new Set() }
    }
  }

  watch([options.visible, project.projectPath], ([visible, path]) => {
    stop()
    found.value = null
    if (visible && path) void refresh()
  }, { immediate: true })
  watch(project.fileChanges, () => {
    if (!options.visible.value || !project.projectPath.value) return
    clearTimeout(timer)
    timer = setTimeout(() => { void refresh() }, REFRESH_DELAY_MS)
  })
  onUnmounted(stop)

  function updateRecent(update: (files: readonly string[]) => string[]): void {
    const { workspaces } = appState.state.value.projects
    appState.updateProjects({ workspaces: updateProjectWorkspaceState(workspaces, project.projectPath.value,
      current => ({ ...current, recentFiles: update(current.recentFiles ?? []) })) })
  }
  const forgetFile = (path: string): void => updateRecent(files => files.filter(file => file !== path))
  watch(options.openedPath, (opened) => {
    if (!opened || !project.projectPath.value) return
    const path = project.getRelativeProjectPath(opened)
    if (path) updateRecent(files => [path, ...files.filter(file => file !== path)])
  }, { immediate: true })

  /** 上一个还没做完时不理会，连点不会新建两份。 */
  let running = false
  function once<Args extends unknown[]>(run: (...args: Args) => unknown) {
    return async (...args: Args): Promise<void> => {
      if (running) return
      running = true
      try { await run(...args) }
      catch (error) { notifyAppError('OC-E2003', { args, error }) }
      finally { running = false }
    }
  }

  return {
    overview, forgetFile,
    openCard: once(options.openCard), openFile: once(options.openFile), createFile: once(options.createFile),
  }
}

/** 显示用的文件名，不带文件夹和扩展名。 */
export const startFileName = (path: string): string => getPathBasename(path).replace(/\.[^.]+$/, '')
