/** 工具能用到的应用能力由外壳交进来，这里再加上“读写项目里的一个文件”。 */
import type { Ref } from 'vue'
import { getPathBasename, getPathDirectory, normalizePath } from '../../shared/model/filePath'
import type { EditorSession } from '../editor-runtime/session/editorSession'
import type { ExportPlan, ExportPreparationResult, ExportRunResult } from '../exporting/exportTask'
import type { ExportProfile } from '../workspace/model/projectExportProfile'
import { fileSystemService } from '../workspace/services/fileSystemService'
import type { useProjectStore } from '../workspace/store/projectStore'
import { McpToolError } from './mcpTool'

export type McpHost = {
  project: ReturnType<typeof useProjectStore>
  sessions: Readonly<Ref<readonly EditorSession[]>>
  recentProjects: () => readonly string[]
  /** 走“关闭当前项目”的流程；要用户先回答未保存确认时返回 false。 */
  activateProject: (path: string, entry?: string) => Promise<boolean>
  /** 在工作台里打开给用户看。 */
  showFile: (path: string) => Promise<unknown>
  remapSessionPaths: (from: string, to: string) => void
  closeSessionsByPath: (path: string) => void
  exports: {
    listDocuments: (signal: AbortSignal) => Promise<readonly string[]>
    listProfiles: () => Promise<ExportProfile[]>
    saveProfile: (profile: ExportProfile) => Promise<void>
    deleteProfile: (id: string) => Promise<void>
    /** 存过或删过配置之后，让导出空间重新读一遍。 */
    profilesChanged: () => void
    isRunning: Readonly<Ref<boolean>>
    prepare: (profile: ExportProfile) => Promise<ExportPreparationResult>
    planPreview: (profile: ExportProfile, signal: AbortSignal) => Promise<ExportPreparationResult>
    run: (plan: ExportPlan) => Promise<ExportRunResult | null>
  }
}

export function requireProject(host: McpHost): string {
  if (!host.project.projectPath.value) throw new McpToolError('No project is open. Use open_project or create_project first.')
  return normalizePath(host.project.projectPath.value)
}

/** 只接受当前项目里的路径，返回相对项目根的写法。 */
export function projectRelativePath(host: McpHost, input: string): string {
  const root = requireProject(host)
  const path = normalizePath(input.trim())
  const inside = path === root ? '' : path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path
  const segments = inside.split('/').filter(segment => segment !== '.')
  if (/^(?:[a-z]:)?\//i.test(inside) || segments.includes('..')) throw new McpToolError(`"${input}" is outside the open project`)
  if (segments.some(segment => segment.toLowerCase() === '.git')) throw new McpToolError('The version control folder cannot be accessed')
  return segments.join('/')
}

function findSession(host: McpHost, relativePath: string): EditorSession | undefined {
  const path = host.project.resolveProjectPath(relativePath).toLowerCase()
  return host.sessions.value.find(session => session.state.path?.toLowerCase() === path)
}

/** 编辑器里打开着的，以编辑器里的内容为准。 */
export async function readProjectText(host: McpHost, relativePath: string): Promise<string> {
  const session = findSession(host, relativePath)
  if (!session) return await host.project.readFile(relativePath)
  await session.reloadFromDisk()
  await session.flush()
  return session.state.draftContent
}

/**
 * 改一个项目文件。打开着的文件经过它的编辑器，画布会跟着变，也能撤销；
 * 用户自己还有没保存的改动时不替他保存。
 */
export async function editProjectText(
  host: McpHost,
  relativePath: string,
  change: (content: string) => string,
): Promise<{ saved: boolean; note?: string }> {
  const session = findSession(host, relativePath)
  let saved = true
  if (session) {
    const { state } = session
    if (state.mode === 'diff')
      throw new McpToolError(`${relativePath} is showing a version comparison in OpenCard; the user must leave it first`)
    // 目录监听要等一会儿才报，刚被脚本改过的文件在这里先跟上
    await session.reloadFromDisk()
    if (state.changedOnDisk)
      throw new McpToolError(
        `${relativePath} was changed on disk while OpenCard has unsaved edits to it; the user must save or undo them first`,
      )
    await session.flush()
    saved = !state.isDirty
    const before = state.draftContent
    const next = change(before)
    if (next === before) return { saved }
    session.updateContent(next, { mode: 'immediate', structural: true })
    await session.flush()
    if (state.draftContent === before) throw new McpToolError(`The editor did not accept the change to ${relativePath}`)
    if (saved && (await session.save()) !== 'saved')
      throw new McpToolError(`${relativePath} was changed in the editor but could not be saved`)
  } else {
    const before = await host.project.readFile(relativePath)
    const next = change(before)
    if (next === before) return { saved }
    await host.project.saveFile(relativePath, next)
  }
  // 目录监听要等一会儿才报，这里直接让用到它的地方重读
  if (saved) await refreshResource(host, relativePath)
  return saved
    ? { saved }
    : {
        saved,
        note: `${getPathBasename(relativePath)} already had unsaved edits in OpenCard, so the change is in the open editor but ` +
          'not on disk yet.',
      }
}

/** 新建一个文件，上级文件夹没有就一起建。 */
export async function createProjectFile(host: McpHost, relativePath: string, content: string): Promise<void> {
  await fileSystemService.createDirectory(getPathDirectory(host.project.resolveProjectPath(relativePath)))
  await host.project.saveFile(relativePath, content)
  await refreshResource(host, relativePath)
}

export async function refreshResource(host: McpHost, ...relativePaths: string[]): Promise<void> {
  await host.project.projectResourceEnvironment.value.refresh?.(
    relativePaths.map(path => normalizePath(host.project.resolveProjectPath(path))),
  )
}
