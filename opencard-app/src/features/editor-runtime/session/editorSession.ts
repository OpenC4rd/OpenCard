import { computed, markRaw, reactive, readonly } from 'vue'
import type * as Monaco from 'monaco-editor'
import { getPathBasename, isSameOrDescendantPath, normalizePath } from '../../../shared/model/filePath'
import type { EditorPresentation } from '../../../shared/ui/editorPresentation.types'
import { notifyAppError } from '../../notifications/titlebarNotices'
import { CARD_DOCUMENT_SUFFIX, resolveFileType, resolveFileTypeById } from '../../workspace/model/fileTypes'
import { fileSystemService } from '../../workspace/services/fileSystemService'
import { useProjectStore } from '../../workspace/store/projectStore'
import { editorHistoryManager } from '../history/editorHistoryManager'
import type { ContentHistoryOperationMeta } from '../history/contentHistory'
import type { EditorCapabilities, EditorInstance } from '../editorProtocol'
import type { EditorDiffUiState } from '../model/editorUiState'

type SessionResourceKind = 'workspace' | 'external' | 'draft'
export type SessionSaveResult = 'saved' | 'cancelled' | 'skipped'
type EditorSessionDiffState = {
  beforeRevisionId: string | null
  afterRevisionId: string | null
  uiState?: EditorDiffUiState
}
export type EditorSessionState = {
  id: string
  resourceKind: SessionResourceKind
  path: string | null
  fileTypeId: string
  name: string
  editorId: string
  savedContent: string
  draftContent: string
  isDirty: boolean
  /**
   * An immediate-save editor's edit is already on its way to disk. While it is, the session is dirty
   * but asks nothing of the user, so the unsaved mark stays hidden; a save that fails or cannot run
   * clears this and leaves the session dirty, which is when the mark means something.
   */
  autoSavePending?: boolean
  /** 别处改过这个文件，而这里还有没保存的改动：两边只能留一个，由用户决定。 */
  changedOnDisk?: boolean
  isPreview: boolean
  /** undefined: not declared yet; null: use the resource name. */
  presentation?: EditorPresentation | null
  mode: 'edit' | 'diff'
  diff?: EditorSessionDiffState
  viewState: Record<string, unknown>
}

export type EditorSession = ReturnType<typeof createEditorSession>

export function createEditorSession(initial: Omit<EditorSessionState, 'viewState'>, resolveCapabilities: (editorId: string) => EditorCapabilities | undefined) {
  const state = reactive<EditorSessionState>({ ...initial, viewState: {} })
  const project = useProjectStore()
  let closed = false
  let bindings = 0
  let editor: EditorInstance | null = null
  let lastCanSave = true
  const canSave = () => editor ? editor.canSave !== false : lastCanSave
  let saveQueue: Promise<unknown> = Promise.resolve()
  let autoSaveTimer: ReturnType<typeof setTimeout> | undefined
  let autoSaveTicket = 0
  const history = editorHistoryManager
  const declaration = () => resolveCapabilities(state.editorId)

  function publish(content: string, dirty: boolean): void {
    if (closed) return
    if (state.resourceKind === 'draft' && state.fileTypeId === 'opencard') {
      try {
        const document = JSON.parse(content)
        if (document.type === 'card-document' && typeof document.name === 'string') {
          const name = document.name.trim().replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_').replace(/[. ]+$/g, '')
          if (name) state.name = name.toLowerCase().endsWith(CARD_DOCUMENT_SUFFIX) ? name : `${name}${CARD_DOCUMENT_SUFFIX}`
        }
      } catch { /* Invalid source remains editable. */ }
    }
    state.draftContent = content
    state.isDirty = dirty
    if (dirty) state.isPreview = false
  }
  publish(state.draftContent, state.isDirty)
  history.initialize(state.id, declaration()?.history ?? 'none', state.draftContent, publish)

  function updateContent(content: string, meta?: ContentHistoryOperationMeta): void {
    if (closed || state.mode === 'diff') return
    applyContent(content, meta)
    scheduleImmediateSave()
  }

  function applyContent(content: string, meta?: ContentHistoryOperationMeta): void {
    if (history.kind(state.id) === 'none' || (history.kind(state.id) === 'monaco' && !history.getMonacoModel(state.id))) {
      publish(content, content !== state.savedContent)
    } else history.recordContent(state.id, content, meta)
  }

  /** Every content change of an immediate-save editor goes to disk: edits, and undo/redo alike. */
  function scheduleImmediateSave(): void {
    if (!declaration()?.immediateSave) return
    const ticket = ++autoSaveTicket
    state.autoSavePending = true
    clearTimeout(autoSaveTimer)
    autoSaveTimer = setTimeout(() => {
      void save().catch(error => notifyAppError('OC-E4002', error)).finally(() => {
        // A later edit has scheduled its own save; this one no longer speaks for the session.
        if (ticket === autoSaveTicket && !closed) state.autoSavePending = false
      })
    }, 0)
  }

  async function travel(step: 'undo' | 'redo'): Promise<void> {
    if (closed || state.mode !== 'edit') return
    await flush()
    const before = state.draftContent
    await history[step](state.id)
    if (state.draftContent !== before) scheduleImmediateSave()
  }

  async function flush(): Promise<void> {
    await editor?.flush?.()
    await history.flush(state.id)
  }

  const readDisk = (path: string) => (state.resourceKind === 'workspace' ? project : fileSystemService).readFile(path)

  /** 文件类型决定用哪个编辑器；撤销方式不同时，历史从现在的内容重新开始。 */
  function setFileType(type: ReturnType<typeof resolveFileType>): void {
    Object.assign(state, { fileTypeId: type.id, editorId: type.editorId })
    const kind = declaration()?.history ?? 'none'
    if (kind === history.kind(state.id)) return
    history.initialize(state.id, kind, state.draftContent, publish)
    history.markSaved(state.id, state.savedContent)
  }

  async function write(targetPath?: string, saveAs = false): Promise<SessionSaveResult> {
    clearTimeout(autoSaveTimer)
    if (closed || (saveAs && state.mode === 'diff') || declaration()?.content === 'none') return 'skipped'
    await flush()
    if (closed || !canSave()) return 'skipped'
    let path = targetPath ?? (saveAs ? null : state.path)
    const fileType = state.path ? resolveFileType(state.path, project.projectPath.value) : resolveFileTypeById(state.fileTypeId)
    if (!path) {
      const { i18n } = await import('../../../i18n')
      path = await fileSystemService.pickSavePath({
        defaultPath: project.projectPath.value ? `${normalizePath(project.projectPath.value)}/${state.name}` : state.name,
        title: i18n.global.t(saveAs ? 'app.dialogs.saveFileAs' : 'app.dialogs.saveFile'),
        fileTypeName: fileType.id, extensions: fileType.extensions,
      })
      if (!path) return 'cancelled'
    }
    if (closed) return 'skipped'
    // Flush again after the picker: it may have stayed open while editing continued.
    await flush()
    if (closed || !canSave()) return 'skipped'
    path = normalizePath(path)
    const content = state.draftContent
    const absolute = /^[a-z]:\//i.test(path) || path.startsWith('/')
    const resourceKind = project.projectPath.value && (!absolute || isSameOrDescendantPath(path, project.projectPath.value)) ? 'workspace' : 'external'
    const nextType = resolveFileType(path, resourceKind === 'workspace' ? project.projectPath.value : undefined)
    const sourcePath = state.path
    let savedContent = content
    if (resourceKind === 'workspace') savedContent = await project.saveFile(path, content)
    else await fileSystemService.writeFile(path, content)
    if (closed) return 'saved'
    const newerContent = state.draftContent !== content
    const adopted = state.path === sourcePath
    if (adopted) {
      const name = getPathBasename(path)
      if (name !== state.name) state.presentation = null
      state.path = path
      state.name = name
      state.resourceKind = resourceKind
    }
    state.savedContent = savedContent
    state.changedOnDisk = false
    if (!newerContent && savedContent !== content) {
      history.recordContent(state.id, savedContent)
      state.draftContent = savedContent
    }
    history.markSaved(state.id, savedContent)
    state.isDirty = state.draftContent !== savedContent
    if (adopted && nextType.id !== 'plaintext') setFileType(nextType)
    return 'saved'
  }

  function enqueueSave(path?: string, saveAs = false): Promise<SessionSaveResult> {
    const result = saveQueue.then(() => write(path, saveAs))
    saveQueue = result.catch(() => {})
    return result
  }
  function save(path?: string): Promise<SessionSaveResult> { return enqueueSave(path) }

  /** 磁盘上的内容换了就跟上，能撤销；自己还有没保存的改动时不动，只标记出来。和保存排队，免得读到一半的自己。 */
  function reloadFromDisk(): Promise<void> {
    const result = saveQueue.then(async () => {
      const path = state.path
      if (closed || !path || declaration()?.content === 'none') return
      const content = await readDisk(path).catch(() => null)
      await flush()
      // 文件没了就保留编辑器里的这一份
      if (closed || content === null || state.path !== path) return
      state.changedOnDisk = content !== state.savedContent && content !== state.draftContent && state.isDirty
      if (content === state.savedContent || state.changedOnDisk) return
      state.savedContent = content
      history.markSaved(state.id, content)
      applyContent(content)
      state.isDirty = state.draftContent !== content
    })
    saveQueue = result.catch(() => {})
    return result
  }

  function release(): void {
    if (closed && bindings === 0) history.release(state.id)
  }
  function bind(instance: EditorInstance): () => void {
    if (closed) return () => {}
    bindings++
    // 对比画面看不出内容能不能保存，沿用编辑画面最后的结论。
    if (state.mode !== 'diff') editor = instance
    let attached = true
    return () => {
      if (!attached) return
      attached = false
      if (editor === instance) { lastCanSave = instance.canSave !== false; editor = null }
      bindings--
      release()
    }
  }

  return markRaw({
    state: readonly(state),
    get disposed() { return closed },
    canUndo: computed(() => history.state(state.id).canUndo),
    canRedo: computed(() => history.state(state.id).canRedo),
    updateContent,
    updateViewState(editorId: string, patch: Record<string, unknown>): void {
      if (!closed) state.viewState[editorId] = { ...(state.viewState[editorId] as object ?? {}), ...patch }
    },
    setPresentation(presentation: EditorPresentation | null): void {
      if (!closed) state.presentation = presentation
    },
    setPreview(preview: boolean): void { if (!closed) state.isPreview = preview },
    setMode(mode: 'edit' | 'diff', diff?: EditorSessionDiffState): void {
      if (!closed) { state.mode = mode; if (diff) state.diff = diff }
    },
    updateDiffUiState(uiState: EditorDiffUiState): void {
      if (!closed && state.diff) state.diff.uiState = uiState
    },
    remapPath(path: string): void {
      if (closed) return
      const type = resolveFileType(path, project.projectPath.value)
      const unread = declaration()?.content === 'none' && resolveCapabilities(type.editorId)?.content !== 'none' && !state.isDirty
      Object.assign(state, { path, name: getPathBasename(path), presentation: null })
      if (!unread) { setFileType(type); return }
      // 图片这类文件打开时没有读过内容。先读完再换编辑器，不然会把空内容存回去。
      saveQueue = saveQueue.then(async () => {
        const content = await readDisk(path)
        if (closed || state.path !== path) return
        state.savedContent = state.draftContent = content
        setFileType(type)
      }).catch(error => notifyAppError('OC-E2003', { path, error }))
    },
    flush, save, reloadFromDisk,
    saveAs: () => enqueueSave(undefined, true),
    undo: () => travel('undo'),
    redo: () => travel('redo'),
    textModel: {
      get: () => history.getMonacoModel(state.id),
      attach: (model: Monaco.editor.ITextModel) => { if (!closed) history.attachMonacoModel(state.id, model); else model.dispose() },
    },
    bind,
    dispose(): void { closed = true; clearTimeout(autoSaveTimer); release() },
  })
}
