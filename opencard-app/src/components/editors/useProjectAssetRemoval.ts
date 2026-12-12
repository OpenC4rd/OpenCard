import type { ContentHistoryOperationMeta } from '../../features/editor-runtime/history/contentHistory'
import { notifyError } from '../../features/notifications/titlebarNotices'
import { resolveResourcePath } from '../../features/workspace/model/scopedResourcePath'
import { fileSystemService } from '../../features/workspace/services/fileSystemService'
import { stageProjectAssetFiles } from '../../features/workspace/services/projectAssetFileHistory'

/**
 * 从登记表移除条目，并把只归它用的托管文件一起移进暂存：撤销一次，登记和文件同时回来，所以不用确认。
 * 仍被引用的、不在托管目录里的文件不动；文件移不走时报告原因，条目保留。
 */
export function useProjectAssetRemoval(options: {
  projectRoot: () => string
  /** 相对项目根，如 `.opencard/fonts`。 */
  managedDirectory: string
  label: string
  failureMessage: (message: string) => string
}) {
  let busy = false

  async function remove(request: {
    removedSources: readonly string[]
    remainingSources: readonly string[]
    /** 按此刻的文档移除条目并写入历史；没写成返回 false。 */
    commit: (history: ContentHistoryOperationMeta) => boolean
  }): Promise<void> {
    if (busy) return
    busy = true
    let resource: Awaited<ReturnType<typeof stageProjectAssetFiles>> | undefined
    try {
      const prefix = `${options.managedDirectory}/`.toLocaleLowerCase()
      const remaining = new Set(request.remainingSources.map(source => source.toLocaleLowerCase()))
      const paths: string[] = []
      for (const source of new Set(request.removedSources)) {
        if (!source.toLocaleLowerCase().startsWith(prefix) || remaining.has(source.toLocaleLowerCase())) continue
        const root = options.projectRoot()
        const resolved = resolveResourcePath({ scopeRootPath: root, projectRootPath: root, reference: source })
        if (!resolved.ok) throw new Error(resolved.message)
        // 文件已经不在了也要能移除条目。
        if (await fileSystemService.fileExists(resolved.value)) paths.push(resolved.value)
      }
      if (paths.length > 0) resource = await stageProjectAssetFiles(paths, undefined, undefined, options.label)
      const committed = request.commit({ mode: 'immediate', label: `remove-project-${options.label}`, structural: true, resource })
      if (!committed) await restore(resource)
    } catch (error) {
      await restore(resource).catch(() => undefined)
      notifyError(options.failureMessage(error instanceof Error ? error.message : String(error)))
    } finally {
      busy = false
    }
  }

  return { remove }
}

async function restore(resource: Awaited<ReturnType<typeof stageProjectAssetFiles>> | undefined): Promise<void> {
  await resource?.undo()
  await resource?.release()
}
