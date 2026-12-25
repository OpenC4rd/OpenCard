import { nextTick } from 'vue'
import { useI18n } from 'vue-i18n'
import { notifyAppError, notifySuccess, notifyWarning } from '../../notifications/titlebarNotices'
import type {
  OcNodeActionEvent,
  OcNodeActivateEvent,
  OcNodeCollection,
  OcNodeDropRule,
  OcNodeExpansionEvent,
  OcNodeExternalDropEvent,
  OcNodeMoveEvent,
  OcNodeRenameCommitEvent,
  OcNodeSelectionEvent,
} from '../../../shared/ui/node/node.types'
import type { Ref } from 'vue'
import { isProjectIndexSkippedPath } from '../../workspace/model/projectStructure'
import { getPathBasename, getPathDirectory, isSameOrDescendantPath, normalizePath } from '../../../shared/model/filePath'
import {
  OPENED_EDITOR_CLOSE_ACTION_KEY, PROJECT_PACKAGE_ADD_ACTION_KEY,
  PROJECT_ENTRY_RENAME_ACTION_KEY, PROJECT_ENTRY_CONFIRM_DELETE_ACTION_KEY,
  PROJECT_ENTRY_REVEAL_ACTION_KEY, PROJECT_ENTRY_COPY_RELATIVE_PATH_ACTION_KEY,
  PROJECT_ENTRY_COPY_ABSOLUTE_PATH_ACTION_KEY, PROJECT_ENTRY_DUPLICATE_ACTION_KEY,
} from './useWorkbenchFileTree'
import type { useWorkbenchFileTree } from './useWorkbenchFileTree'
import type { useProjectStore } from '../../workspace/store/projectStore'
import { COVER_IMAGE_EXTENSIONS } from '../../workspace/model/projectCover'
import { fileSystemService } from '../../workspace/services/fileSystemService'
import { createDefaultOpenCardContent } from '../../workspace/store/editorSessionManager'
import { createDefaultOcstateContent } from '../../../entities/ocstate/ocstate'
import type { ProjectNewEntryKind } from '../shellSidebarConfig'

export function useWorkbenchActions(options: {
  projectPath: Readonly<Ref<string>>
  openedEditorTreeData: Readonly<Ref<OcNodeCollection>>
  tree: Pick<ReturnType<typeof useWorkbenchFileTree>, 'handleOpenedEditorsSelect' | 'handleProjectManagementSelect'
    | 'handleFileTreeSelect' | 'selectedProjectEntryKeys' | 'setProjectManagementEntryExpanded' | 'findProjectEntryByKey' | 'setProjectEntryExpanded'>
  project: Pick<ReturnType<typeof useProjectStore>, 'setDirectoryExpanded' | 'readDirectoryEntries' | 'indexedEntries' | 'directoryStates'
    | 'renameEntry' | 'planEntryDrop' | 'moveEntryTo' | 'copyExternalEntriesIntoProject' | 'duplicateProjectEntry'
    | 'revealEntryInFileManager' | 'getRelativeProjectPath' | 'createEntryWithAvailableName'>
  close: {
    requestSessionClose: (ids: readonly string[]) => Promise<unknown>
    requestPathTrash: (path: string) => Promise<unknown>
    requestPathChanges: (paths: readonly string[], perform: () => Promise<void>) => Promise<unknown>
    performPathTrash: (path: string) => Promise<void>
  }
  editor: {
    openFile: (path: string) => Promise<void>
    remapSessionPaths: (fromPath: string, toPath: string) => void
    resolveFileType: (path: string) => { id: string }
  }
  projectManagement: { pickAndAddPackage: () => Promise<void> }
  beginRename: Ref<{ beginRename: (key: string) => Promise<void> } | null>
  managementTree: Ref<{ beginRename: (key: string) => Promise<void> } | null>
}) {
  const { t, locale } = useI18n()
  async function runProjectEntryAction(
    actionKey: string, path: string, tree: typeof options.beginRename,
  ): Promise<void> {
    if (actionKey === PROJECT_ENTRY_RENAME_ACTION_KEY) {
      await tree.value?.beginRename(path)
      return
    }
    if (actionKey === PROJECT_ENTRY_CONFIRM_DELETE_ACTION_KEY) {
      try { await options.close.requestPathTrash(path) }
      catch (error) { notifyAppError('OC-E3016', { path, error }, locale.value) }
      return
    }
    if (actionKey === PROJECT_ENTRY_REVEAL_ACTION_KEY) {
      try { await options.project.revealEntryInFileManager(path) }
      catch (error) { notifyAppError('OC-E2004', { actionKey, path, error }, locale.value) }
      return
    }
    if (actionKey !== PROJECT_ENTRY_COPY_RELATIVE_PATH_ACTION_KEY && actionKey !== PROJECT_ENTRY_COPY_ABSOLUTE_PATH_ACTION_KEY) return
    const relative = actionKey === PROJECT_ENTRY_COPY_RELATIVE_PATH_ACTION_KEY
    try { await navigator.clipboard.writeText(relative ? options.project.getRelativeProjectPath(path) : path) }
    catch (error) {
      notifyAppError('OC-E1002', { source: relative ? 'project-relative-path' : 'project-absolute-path', path, error }, locale.value)
    }
  }
  async function handleProjectTreeItemToggle(itemKey: string, expanded: boolean): Promise<void> {
    const entry = options.tree.findProjectEntryByKey(itemKey)
    if (!entry) return
    if (!entry.isDirectory) {
      options.tree.setProjectEntryExpanded(entry.key, expanded)
      return
    }
    options.project.setDirectoryExpanded(entry.key, expanded)
    if (!expanded) return
    try { await options.project.readDirectoryEntries(entry.key) }
    catch (error) { notifyAppError('OC-E2001', { path: entry.key, error }, locale.value) }
  }
  let loadingProjectTree = false
  /** 文件夹平时展开才读取；筛选要找整个项目，先把没读过的逐层读完。失败由读取环节自己报告。 */
  async function loadProjectTree(): Promise<void> {
    if (loadingProjectTree) return
    loadingProjectTree = true
    const projectPath = options.projectPath.value
    const requested = new Set<string>()
    const isPending = ({ name, isDirectory }: { name: string, isDirectory?: boolean }) => isDirectory
      && !requested.has(name) && !options.project.directoryStates.has(name) && !isProjectIndexSkippedPath(name)
    try {
      for (;;) {
        const pending = options.project.indexedEntries.value.filter(isPending)
        if (pending.length === 0) return
        for (const { name } of pending) {
          if (options.projectPath.value !== projectPath) return
          requested.add(name)
          await options.project.readDirectoryEntries(name)
        }
      }
    } finally { loadingProjectTree = false }
  }
  function handleOpenedEditorSelectionChange(event: OcNodeSelectionEvent): void {
    options.tree.handleOpenedEditorsSelect(event.selectedKeys)
  }
  async function handleOpenedEditorAction(event: OcNodeActionEvent): Promise<void> {
    if (event.actionKey === OPENED_EDITOR_CLOSE_ACTION_KEY) await options.close.requestSessionClose([event.key])
  }
  async function handleOpenedEditorAuxClick(event: MouseEvent): Promise<void> {
    if (event.button !== 1 || !(event.target instanceof Element)) return
    const key = event.target.closest<HTMLElement>('[data-oc-tree-key]')?.dataset.ocTreeKey
    if (!key || !options.openedEditorTreeData.value.items.has(key)) return
    event.preventDefault()
    await options.close.requestSessionClose([key])
  }
  async function handleProjectManagementSelectionChange(event: OcNodeSelectionEvent): Promise<void> {
    await options.tree.handleProjectManagementSelect(event.selectedKeys)
  }
  function handleProjectManagementExpansionChange(event: OcNodeExpansionEvent): void {
    options.tree.setProjectManagementEntryExpanded(event.key, event.expanded)
  }
  async function handleProjectManagementAction(event: OcNodeActionEvent): Promise<void> {
    if (event.actionKey === PROJECT_PACKAGE_ADD_ACTION_KEY) {
      await options.projectManagement.pickAndAddPackage()
      return
    }
    await runProjectEntryAction(event.actionKey, event.key, options.managementTree)
  }
  async function handleProjectSelectionChange(event: OcNodeSelectionEvent): Promise<void> {
    await options.tree.handleFileTreeSelect(event.selectedKeys)
  }
  async function handleProjectExpansionChange(event: OcNodeExpansionEvent): Promise<void> {
    await handleProjectTreeItemToggle(event.key, event.expanded)
  }
  async function handleProjectRenameCommit(event: OcNodeRenameCommitEvent): Promise<void> {
    const result = await options.project.renameEntry(event.key, event.name)
    if (result.ok) options.editor.remapSessionPaths(result.fromPath, result.toPath)
    // 名字没改（输入框里原样确认）不是失败：什么都没发生，也就不必报。
    else if (result.reason !== 'same-path') notifyWarning(t('app.notifications.renameRejected'))
  }
  async function handleProjectMove(event: OcNodeMoveEvent): Promise<void> {
    const plan = options.project.planEntryDrop(event)
    if (typeof plan === 'string') return
    let failed = 0
    for (const { from, to } of plan.moves) {
      if (await options.project.moveEntryTo(from, to)) options.editor.remapSessionPaths(from, to)
      else failed += 1
    }
    if (failed > 0) notifyWarning(t('app.notifications.moveRejected', { count: failed }))
  }
  /** 文件夹里没有手动顺序，落点一律是收下它们的那个文件夹。 */
  const projectDropRule: OcNodeDropRule = (move) => {
    const plan = options.project.planEntryDrop(move)
    if (typeof plan === 'string') return { denied: t(`sidebar.dropDenied.${plan}`) }
    const { directory } = plan
    return {
      label: t('sidebar.dropInto', { name: getPathBasename(directory) }),
      landing: { targetKey: directory === normalizePath(options.projectPath.value) ? null : directory, position: 'inside' },
    }
  }
  async function handleProjectExternalDrop(event: OcNodeExternalDropEvent): Promise<void> {
    const result = await options.project.copyExternalEntriesIntoProject({ paths: event.payload, targetKey: event.targetKey, position: event.position })
    if (!result.ok) { notifyWarning(t('app.notifications.externalDropRejected')); return }
    if (result.copied > 0) notifySuccess(t('app.notifications.externalDropCopied', { count: result.copied }))
    if (result.failed > 0) notifyWarning(t('app.notifications.externalDropFailed', { count: result.failed }))
    if (result.copied === 0 && result.failed === 0) notifyWarning(t('app.notifications.externalDropSkipped'))
  }
  async function importImages(): Promise<void> {
    const payload = await fileSystemService.pickFiles({
      title: t('app.start.importImages'), fileTypeName: t('app.start.imageFiles'), extensions: [...COVER_IMAGE_EXTENSIONS],
    })
    if (payload.length > 0) await handleProjectExternalDrop({ payload, targetKey: null, position: 'inside' })
  }
  /** 新建在选中的文件夹里（选中文件时和它同级，没选中时在项目根），并选中它；返回它的路径。 */
  async function createProjectEntry(kind: ProjectNewEntryKind): Promise<string> {
    const selectedKey = options.tree.selectedProjectEntryKeys.value[0]
    const selected = selectedKey ? options.tree.findProjectEntryByKey(selectedKey) : null
    const directory = selected?.isDirectory ? selected.key : getPathDirectory(selected?.key ?? '')
    const parentPath = directory || options.projectPath.value
    if (options.tree.findProjectEntryByKey(parentPath)?.isDirectory) options.project.setDirectoryExpanded(parentPath, true)
    const baseName = t({
      folder: 'sidebar.fileActions.newFolderName', opencard: 'sidebar.fileActions.newOpenCardName',
      ocstate: 'sidebar.fileActions.newOcstateName', markdown: 'sidebar.fileActions.newMarkdownName',
      text: 'sidebar.fileActions.newTextName',
    }[kind])
    const content = kind === 'opencard' ? createDefaultOpenCardContent(baseName)
      : kind === 'ocstate' ? createDefaultOcstateContent() : ''
    const path = await options.project.createEntryWithAvailableName(parentPath, baseName, kind === 'folder' ? 'folder' : 'file', content)
    options.tree.selectedProjectEntryKeys.value = [path]
    await nextTick()
    return path
  }
  /** 副本留在原处并选中；只有一个时接着改名，和新建文件一样。 */
  async function duplicateEntries(paths: readonly string[]): Promise<void> {
    const created: string[] = []
    for (const path of paths) {
      try { created.push(await options.project.duplicateProjectEntry(path)) }
      catch (error) { notifyAppError('OC-E2009', { path, error }, locale.value) }
    }
    if (created.length === 0) return
    options.tree.selectedProjectEntryKeys.value = created
    await nextTick()
    if (created.length === 1) await options.beginRename.value?.beginRename(created[0]!)
  }
  async function handleProjectAction(event: OcNodeActionEvent): Promise<void> {
    const entry = options.tree.findProjectEntryByKey(event.key)
    if (!entry) return
    const selection = options.tree.selectedProjectEntryKeys.value
    const paths = selection.includes(entry.key) ? [...selection] : [entry.key]
    const roots = paths.filter(path => !paths.some(parent => parent !== path && isSameOrDescendantPath(path, parent)))
    if (event.actionKey === PROJECT_ENTRY_DUPLICATE_ACTION_KEY) return duplicateEntries(roots)
    if (paths.length === 1) {
      await runProjectEntryAction(event.actionKey, entry.key, options.beginRename)
      return
    }
    if (event.actionKey === PROJECT_ENTRY_RENAME_ACTION_KEY) return
    if (event.actionKey === PROJECT_ENTRY_CONFIRM_DELETE_ACTION_KEY) {
      try {
        await options.close.requestPathChanges(roots, async () => {
          for (const path of roots) await options.close.performPathTrash(path)
        })
      } catch (error) { notifyAppError('OC-E3016', { path: entry.key, paths: roots, error }, locale.value) }
      return
    }
    if (event.actionKey === PROJECT_ENTRY_COPY_RELATIVE_PATH_ACTION_KEY || event.actionKey === PROJECT_ENTRY_COPY_ABSOLUTE_PATH_ACTION_KEY) {
      try {
        await navigator.clipboard.writeText(paths.map(path => event.actionKey === PROJECT_ENTRY_COPY_RELATIVE_PATH_ACTION_KEY
          ? options.project.getRelativeProjectPath(path) : path).join('\n'))
      } catch (error) { notifyAppError('OC-E1002', { paths, error }, locale.value) }
      return
    }
    await runProjectEntryAction(event.actionKey, entry.key, options.beginRename)
  }
  async function handleProjectNodeActivate(event: OcNodeActivateEvent): Promise<void> {
    const entry = options.tree.findProjectEntryByKey(event.key)
    if (!entry) return
    if (entry.isDirectory) { await handleProjectTreeItemToggle(entry.key, !entry.isExpanded); return }
    if (options.editor.resolveFileType(entry.key).id === 'font') return
    await options.editor.openFile(entry.key)
  }
  return {
    handleProjectTreeItemToggle,
    loadProjectTree,
    handleOpenedEditorSelectionChange,
    handleOpenedEditorAction,
    handleOpenedEditorAuxClick,
    handleProjectManagementSelectionChange,
    handleProjectManagementExpansionChange,
    handleProjectManagementAction,
    handleProjectSelectionChange,
    handleProjectExpansionChange,
    handleProjectRenameCommit,
    handleProjectMove,
    projectDropRule,
    handleProjectExternalDrop,
    handleProjectAction,
    handleProjectNodeActivate,
    createProjectEntry,
    importImages,
  }
}
