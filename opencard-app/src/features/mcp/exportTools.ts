/** 导出配置：看、存、删、运行。 */
import { isRecord } from '../../shared/model/record'
import {
  createExportProfile,
  createExportProfileId,
  createExportRule,
  defaultExportDirectory,
  parseExportProfiles,
  type ExportProfile,
  type ExportRule,
} from '../workspace/model/projectExportProfile'
import { renderFaceToPng } from '../card-rendering/export/renderFaceToPng'
import { createCanvasAssetStore } from '../card-rendering/painter/canvasAssetStore'
import { composeExportPage } from '../exporting/composeExportPage'
import { exportPreviewPageCount, renderExportPreviewPage } from '../exporting/exportPreview'
import { validateExportProfile, type ExportPlan, type ExportPreparationResult } from '../exporting/exportTask'
import { toBase64 } from './documentTools'
import { requireProject, type McpHost } from './mcpHost'
import { defineTool, McpToolError, type McpImage, type McpSchema, type McpTool } from './mcpTool'

const MAX_PREVIEW_PAGES = 8
const MAX_LISTED_FILES = 50

const idSchema: McpSchema = { type: 'string', description: 'Profile id from list_export_profiles.' }
const profileSchema: McpSchema = {
  type: 'object',
  description:
    'Fields to set, same shape as in list_export_profiles; omitted ones keep their value. rule.kind: images, pdf or objects. ' +
    'documents takes project paths and globs. File names and folders take variables; see get_reference topic "export".',
}

/** 对象逐层合并，数组和单个值整个换掉。 */
function mergeDeep(target: unknown, changes: unknown): unknown {
  if (!isRecord(target) || !isRecord(changes)) return changes
  return { ...target, ...Object.fromEntries(Object.entries(changes).map(([key, value]) => [key, mergeDeep(target[key], value)])) }
}

/** 读取时非法的值会悄悄退回默认值；agent 需要知道哪一项没被接受。 */
function findRejected(requested: unknown, accepted: unknown, path: string): string | null {
  if (!isRecord(requested)) return JSON.stringify(requested) === JSON.stringify(accepted) ? null : path
  for (const [key, value] of Object.entries(requested)) {
    const rejected = findRejected(value, isRecord(accepted) ? accepted[key] : undefined, path ? `${path}.${key}` : key)
    if (rejected) return rejected
  }
  return null
}

export function mergeExportProfile(base: ExportProfile, changes: Record<string, unknown>): ExportProfile {
  const kind = isRecord(changes.rule) ? changes.rule.kind : undefined
  const switched =
    kind !== undefined && kind !== base.rule.kind && ['images', 'pdf', 'objects'].includes(kind as string)
      ? {
          ...base,
          rule: createExportRule(kind as ExportRule['kind']),
          output: { ...base.output, directory: defaultExportDirectory(kind as ExportRule['kind']) },
        }
      : base
  const [profile] = parseExportProfiles([{ ...(mergeDeep(switched, changes) as object), id: base.id }])
  const { id: _id, ...requested } = changes
  const rejected = findRejected(requested, profile, '')
  if (rejected) throw new McpToolError(`profile.${rejected} is not a valid export setting`)
  const [issue] = validateExportProfile({
    ...profile!,
    output: { ...profile!.output, directory: 'x' },
    rule: { ...profile!.rule, fileName: 'x' },
  })
  if (issue) throw new McpToolError(`The profile is not valid: ${issue.code}${issue.path ? ` (${issue.path})` : ''}`)
  return profile!
}

function requirePlan(prepared: ExportPreparationResult): ExportPlan {
  if (!prepared.ok) throw new McpToolError(`Cannot export: ${JSON.stringify(prepared.issues)}`)
  return prepared.plan
}

/** 这次导出会写出哪些文件；图片可能有几百个，只列前面一部分。 */
export function describeExportFiles({ pdf, entries, objects = [] }: ExportPlan) {
  const files = pdf ? [pdf.outputPath] : [...entries, ...objects].map(({ outputPath }) => outputPath)
  return { ...(pdf ? { pages: pdf.pages.length } : {}), fileCount: files.length, files: files.slice(0, MAX_LISTED_FILES) }
}

export function createExportTools(host: McpHost): McpTool[] {
  async function findProfile(id: string): Promise<ExportProfile> {
    requireProject(host)
    const profiles = await host.exports.listProfiles()
    const profile = profiles.find(candidate => candidate.id === id)
    if (!profile)
      throw new McpToolError(`No export profile "${id}"; available: ${profiles.map(candidate => candidate.id).join(', ') || 'none'}`)
    return profile
  }
  return [
    defineTool<object>({
      name: 'list_export_profiles',
      title: 'List export profiles',
      readOnly: true,
      description: 'List the export profiles of the project with all settings.',
      run: async () => {
        requireProject(host)
        return { data: await host.exports.listProfiles() }
      },
    }),
    defineTool<{ id?: string; profile: Record<string, unknown> }>({
      name: 'save_export_profile',
      title: 'Save export profile',
      description: 'Create an export profile, or change one when id is given.',
      properties: { id: { ...idSchema, description: 'Omit to create a new profile.' }, profile: profileSchema },
      required: ['profile'],
      run: async ({ id, profile: changes }) => {
        requireProject(host)
        const base = id ? await findProfile(id) : { ...createExportProfile('Export'), id: createExportProfileId() }
        const profile = mergeExportProfile(base, changes)
        await host.exports.saveProfile(profile)
        host.exports.profilesChanged()
        return { data: profile }
      },
    }),
    defineTool<{ id: string }>({
      name: 'delete_export_profile',
      title: 'Delete export profile',
      destructive: true,
      description: 'Delete an export profile. Exported files stay.',
      properties: { id: idSchema },
      required: ['id'],
      run: async ({ id }) => {
        await findProfile(id)
        await host.exports.deleteProfile(id)
        host.exports.profilesChanged()
        return { data: { deleted: id } }
      },
    }),
    defineTool<{ id: string; pages?: number[] }>({
      name: 'preview_export',
      title: 'Preview export',
      readOnly: true,
      description:
        'See the pages a profile would export, without writing files: PDF sheets with crop marks, or single images. ' +
        `Check them before run_export. At most ${MAX_PREVIEW_PAGES} pages per call.`,
      properties: {
        id: idSchema,
        pages: {
          type: 'array',
          minItems: 1,
          maxItems: MAX_PREVIEW_PAGES,
          items: { type: 'integer', minimum: 1 },
          description: 'Page numbers from 1. Default: the first two.',
        },
      },
      required: ['id'],
      run: async ({ id, pages }) => {
        const { signal } = new AbortController()
        const plan = requirePlan(await host.exports.planPreview(await findProfile(id), signal))
        const pageCount = exportPreviewPageCount(plan)
        const outside = pages?.find(page => page > pageCount)
        if (outside) throw new McpToolError(`There is no page ${outside}; the export has ${pageCount}`)
        const selected = pages ?? [1, 2].filter(page => page <= pageCount)
        const assets = createCanvasAssetStore()
        const images: McpImage[] = []
        try {
          for (const page of selected) {
            const image = await renderExportPreviewPage(plan, page - 1, {
              render: ({ render, faceKey, ...request }) =>
                renderFaceToPng(render.document.faces[faceKey], { ...request, resourceContext: render.resources, signal, assets }),
              reset: () => assets.clear(),
            }, { compose: composeExportPage }, signal)
            images.push({ data: toBase64(new Uint8Array(await image.arrayBuffer())), mimeType: image.type })
          }
        } finally {
          assets.clear()
        }
        return { data: { pages: selected, pageCount }, images }
      },
    }),
    defineTool<{ id: string }>({
      name: 'run_export',
      title: 'Run export',
      destructive: true,
      description:
        'Export with a saved profile and wait for it to finish. Returns the exported files; ' +
        '`skipped` counts those that existed and were left as they were. ' +
        'Large decks can take minutes; the user sees the progress and can cancel.',
      properties: { id: idSchema },
      required: ['id'],
      run: async ({ id }) => {
        const profile = await findProfile(id)
        if (host.exports.isRunning.value) throw new McpToolError('Another export is running in OpenCard')
        const prepared = await host.exports.prepare({ ...profile, output: { ...profile.output, openFolder: false } })
        const plan = requirePlan(prepared)
        const result = await host.exports.run(plan)
        if (!result) throw new McpToolError('The export was cancelled or failed; OpenCard shows the details')
        return { data: { ...result, ...(result.status === 'completed' ? describeExportFiles(plan) : {}) } }
      },
    }),
  ]
}
