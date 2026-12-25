/** 牌桌编辑器要的物体来源能力：算来源现在的指纹、按来源重新导出、跳回去改牌。都走项目导出那一套。 */
import type { Ref } from 'vue'
import type { CardDesignerSessionView } from '../../card-designer/cardDesigner.types'
import type { CardRenderEnvironment } from '../../card-rendering/renderPipeline'
import type { EditorSession } from '../../editor-runtime/session/editorSession'
import { cardFingerprint, objectInstances } from '../../exporting/exportObjects'
import { notifyAppError, notifyWarning } from '../../notifications/titlebarNotices'
import type { ObjectSources, SourcedObject } from '../../ocstate/useObjectSources'
import {
  createExportProfile, createExportRule, defaultExportDirectory, type ExportProfile,
} from '../../workspace/model/projectExportProfile'
import type { useProjectExport } from './useProjectExport'

type ObjectSourcesOptions = Pick<ReturnType<typeof useProjectExport>, 'loadDocumentSnapshot' | 'prepare' | 'run'> & {
  renderEnvironment: Readonly<Ref<Readonly<CardRenderEnvironment>>>
  listProfiles: () => Promise<ExportProfile[]>
  openDocument: (relativePath: string) => Promise<EditorSession | null>
  translate: (key: string, params?: Record<string, unknown>) => string
}

export function createObjectSources(options: ObjectSourcesOptions): ObjectSources {
  const { loadDocumentSnapshot, prepare, run, renderEnvironment, translate } = options

  async function fingerprints(objects: readonly SourcedObject[]): Promise<ReadonlyMap<string, string>> {
    const paths = [...new Set(objects.map(({ source }) => source.document))]
    const documents = new Map(await Promise.all(paths.map(async path =>
      [path, await loadDocumentSnapshot(path).then(snapshot => snapshot.document, () => null)] as const)))
    const compute = async (): Promise<Map<string, string>> => {
      const result = new Map<string, string>()
      for (const { folder, source } of objects) {
        const document = documents.get(source.document)
        const instance = document && objectInstances(document).find(candidate => candidate?.id === source.card)
        if (!document || instance === undefined) continue
        // 一张画不出来的牌不能让别的也没了提醒
        const fingerprint = await cardFingerprint(document, instance, renderEnvironment.value).catch(() => null)
        if (fingerprint) result.set(folder, fingerprint)
      }
      return result
    }
    // 自定义块用到时才开始读，先算一遍让它们读进来，第二遍才准
    await compute()
    await renderEnvironment.value.projectResourceEnvironment?.waitForResources?.()
    return compute()
  }

  /** 按当时用的导出配置分批重新导出；那条配置没了，或者改成导出别的了，就用默认的。 */
  async function refresh(objects: readonly SourcedObject[]): Promise<void> {
    try {
      const profiles = await options.listProfiles()
      for (const id of new Set(objects.map(({ source }) => source.profile))) {
        const targets = objects.filter(({ source }) => source.profile === id)
        const profile = profiles.find(candidate => candidate.id === id && candidate.rule.kind === 'objects')
          ?? { ...createExportProfile(''), id, rule: createExportRule('objects') }
        const prepared = await prepare({
          ...profile,
          documents: [...new Set(targets.map(({ source }) => source.document))],
          output: { ...profile.output, conflict: 'replace', openFolder: false },
        }, targets)
        if (prepared.ok) {
          const result = await run(prepared.plan)
          // 取消的是整次刷新，不只是正在导的这一批
          if (!result || result.status === 'cancelled') return
          continue
        }
        const { code, path = '' } = prepared.issues[0]!
        notifyWarning(translate(`projectExport.validation.${code}`, { path }))
      }
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) notifyAppError('OC-E5006', error)
    }
  }

  return {
    fingerprints,
    refresh,
    open: async ({ document, card }) => {
      const session = await options.openDocument(document)
      const { view } = (session?.state.viewState['card-designer'] ?? {}) as CardDesignerSessionView
      session?.updateViewState('card-designer', { view: { activeFace: 'front', ...view, selectedInstanceId: card ?? null } })
    },
  }
}

/** 第一次摆牌桌：项目里还没有物体时先把这份文档导出成物体，不然牌桌上没东西可放。 */
export async function exportFirstObjects(
  { project, prepare, run, translate }: Pick<ReturnType<typeof useProjectExport>, 'prepare' | 'run'> & {
    project: { scanProjectEntries: () => Promise<readonly { name: string }[]> }
    translate: ObjectSourcesOptions['translate']
  },
  document: string,
): Promise<void> {
  if ((await project.scanProjectEntries()).some(({ name }) => /\.ocobject(\/|$)/i.test(name))) return
  const prepared = await prepare({
    ...createExportProfile(''),
    documents: [document],
    rule: createExportRule('objects'),
    output: { directory: defaultExportDirectory('objects'), conflict: 'replace', openFolder: false },
  })
  if (prepared.ok) {
    await run(prepared.plan)
    return
  }
  const { code, path = '' } = prepared.issues[0]!
  notifyWarning(translate(`projectExport.validation.${code}`, { path }))
}
