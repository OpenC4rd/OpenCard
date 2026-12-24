import type { CardDocument, CardFaceKey, CardInstanceRecord } from '../../entities/card/model'
import { OBJECT_FILE_NAME, OBJECT_FOLDER_SUFFIX } from '../../entities/ocstate/ocobject'
import { getPathDirectory } from '../../shared/model/filePath'
import { prepareCardRender } from '../card-rendering/renderPipeline'
import {
  type ExportDocumentSnapshot,
  type ExportObjectFile,
  type ExportObjectTarget,
  type ExportPlan,
  type ExportPlanEntry,
  type ExportTaskValidationIssue,
  type PrepareExportTaskOptions,
  type ExportPreparationResult,
  matchExportDocuments,
  validateExportProfile,
} from './exportTask'
import { imposeCards, type ExportPdfPage, type ExportSheetCard } from './exportImposition'
import { createExportPageOverlay } from './exportPageRegions'
import { createExportFileVariables, expandExportRegions, expandExportRichText, expandExportTemplate, findExportVariable, sanitizeSegment } from './exportVariables'
import { createExportWatermarkChildren } from './exportWatermark'
import { amountOf } from '../../entities/card/instance'
import { cardFingerprint, createObjectFile, objectInstances } from './exportObjects'
import type { ExportFaces, ExportImagesRule, ExportPdfRule, ExportProfile } from '../workspace/model/projectExportProfile'

function joinPath(directory: string, fileName: string): string {
  const separator = directory.includes('\\') ? '\\' : '/'
  return `${directory.replace(/[\\/]+$/, '')}${separator}${fileName}`
}

function projectionsFor(snapshot: ExportDocumentSnapshot, { rule, selection: selectionMode }: ExportProfile): (CardInstanceRecord | null)[] {
  if (rule.kind === 'objects') return objectInstances(snapshot.document)
  const instances = snapshot.document.instances.filter(instance => instance.excludeFromExport !== 'true')
  return [
    ...(selectionMode !== 'instances' ? [null] : []),
    ...(selectionMode !== 'blueprint' ? instances : []),
  ]
}

const FACE_KEYS: Record<ExportFaces, readonly CardFaceKey[]> = {
  front: ['front'],
  back: ['back'],
  both: ['front', 'back'],
}

const facesOf = (rule: ExportImagesRule): readonly CardFaceKey[] => FACE_KEYS[rule.kind === 'objects' ? 'both' : rule.faces]

function uniqueFileName(stem: string, extension: string, used: Set<string>): string {
  let candidate = `${stem}.${extension}`
  let index = 2
  while (used.has(candidate.toLocaleLowerCase())) {
    candidate = `${stem}_${index}.${extension}`
    index += 1
  }
  used.add(candidate.toLocaleLowerCase())
  return candidate
}

type PlannedCard = {
  instance: CardInstanceRecord | null
  document: CardDocument
  render: ExportPlanEntry['render']
  sourcePath: string
}

function planImages(
  options: PrepareExportTaskOptions,
  cards: readonly PlannedCard[],
  rule: ExportImagesRule,
): ExportPlanEntry[] | ExportTaskValidationIssue {
  const used = new Set<string>()
  const entries: ExportPlanEntry[] = []
  for (const card of cards) {
    for (const faceKey of facesOf(rule)) {
      const name = expandExportTemplate(rule.fileName, createExportFileVariables(card.document, card.instance, card.sourcePath, faceKey, options.environment.dictionary ?? null))
      const token = findExportVariable(name)
      if (token) return { code: 'unknown-variable', path: token }
      const fileName = uniqueFileName(sanitizeSegment(name, 'card'), rule.format === 'jpeg' ? 'jpg' : 'png', used)
      entries.push({ sourcePath: card.sourcePath, outputPath: joinPath(options.profile.output.directory, fileName), faceKey, render: card.render })
    }
  }
  return entries
}

const isTarget = ({ source }: ExportObjectTarget, sourcePath: string, instance: CardInstanceRecord | null): boolean =>
  source.document === sourcePath && source.card === instance?.id

/**
 * 每个物体是一个 `.ocobject` 文件夹，装着定义和各面的图片。牌桌按路径引用物体，所以重名直接报错，不像图片那样自动加后缀。
 * 指定了 `targets` 就写回它们原来的文件夹，牌改了名也不换地方。
 */
async function planObjects(
  { profile, environment, targets }: PrepareExportTaskOptions,
  cards: readonly PlannedCard[],
  rule: ExportImagesRule,
): Promise<Pick<ExportPlan, 'entries' | 'objects'> | ExportTaskValidationIssue> {
  const used = new Set<string>()
  const entries: ExportPlanEntry[] = []
  const objects: ExportObjectFile[] = []
  for (const { document, instance, sourcePath, render } of cards) {
    let folders = targets?.filter(target => isTarget(target, sourcePath, instance)).map(target => target.folder)
    if (!folders) {
      const variables = createExportFileVariables(document, instance, sourcePath, null, environment.dictionary ?? null)
      const expanded = expandExportTemplate(rule.fileName, variables)
      const token = findExportVariable(expanded)
      if (token) return { code: 'unknown-variable', path: token }
      const name = sanitizeSegment(expanded, 'card')
      if (used.has(name.toLocaleLowerCase())) return { code: 'duplicate-object', path: name }
      used.add(name.toLocaleLowerCase())
      folders = [joinPath(profile.output.directory, `${name}${OBJECT_FOLDER_SUFFIX}`)]
    }
    const images = facesOf(rule).map(faceKey => [faceKey, `${faceKey}.${rule.format === 'jpeg' ? 'jpg' : 'png'}`] as const)
    const file = createObjectFile(render.document, images, {
      source: {
        document: sourcePath, ...(instance && { card: instance.id }), profile: profile.id,
        fingerprint: await cardFingerprint(document, instance, environment),
      },
      amount: amountOf(instance),
    })
    if ('invalidSlot' in file) return { code: 'invalid-slot', path: `${sourcePath}: ${file.invalidSlot}` }
    for (const folder of folders) {
      entries.push(...images.map(([faceKey, image]) => ({ sourcePath, outputPath: joinPath(folder, image), faceKey, render })))
      objects.push({ sourcePath, outputPath: joinPath(folder, OBJECT_FILE_NAME), text: file.text })
    }
  }
  return { entries, objects }
}

/** 图片没有整页叠加层，水印直接铺进卡面；变量按卡面各展开一次。 */
function withImageWatermark(
  snapshot: ExportDocumentSnapshot,
  instance: CardInstanceRecord | null,
  profile: PrepareExportTaskOptions['profile'],
  dictionary: Readonly<Record<string, string>> | null,
): CardDocument | ExportTaskValidationIssue {
  const { document, sourcePath } = snapshot
  if (profile.rule.kind === 'pdf' || !profile.watermark.enabled) return document
  const width = Number.parseFloat(document.width)
  const height = Number.parseFloat(document.height)
  const faces = { ...document.faces }
  for (const faceKey of facesOf(profile.rule)) {
    const text = expandExportRichText(profile.watermark.text, createExportFileVariables(document, instance, sourcePath, faceKey, dictionary))
    const token = findExportVariable(text)
    if (token) return { code: 'unknown-variable', path: token }
    faces[faceKey] = {
      ...faces[faceKey],
      children: [...faces[faceKey].children, ...createExportWatermarkChildren({ ...profile.watermark, text }, width, height)],
    }
  }
  return { ...document, faces }
}

function planPdf(
  options: PrepareExportTaskOptions,
  cards: readonly PlannedCard[],
  rule: ExportPdfRule,
): Pick<ExportPlan, 'entries' | 'pdf'> | ExportTaskValidationIssue {
  const entries: ExportPlanEntry[] = []
  const outputPath = joinPath(options.profile.output.directory, `${sanitizeSegment(rule.fileName, 'cards')}.pdf`)
  const place = (card: PlannedCard, faceKey: CardFaceKey): ExportSheetCard => {
    const face = card.render.document.faces[faceKey]
    entries.push({ sourcePath: card.sourcePath, outputPath, faceKey, render: card.render })
    const bleed = face.bleed ?? 0
    return { key: entries.length - 1, width: face.width + bleed * 2, height: face.height + bleed * 2, bleed }
  }
  const printed = cards.flatMap(card => Array<PlannedCard>(rule.useAmount ? amountOf(card.instance) : 1).fill(card))
  const duplex = rule.faces === 'both' && rule.paper.duplex !== 'none'
  const fronts = printed.flatMap(card => (duplex ? ['front' as const] : FACE_KEYS[rule.faces]).map(face => place(card, face)))
  const backs = duplex ? printed.map(card => place(card, 'back')) : null
  if (fronts.length === 0) return { code: 'empty-plan' }
  const pages = imposeCards(rule.paper, fronts, backs)
  if (!pages) return { code: 'paper-too-small' }

  const finished: ExportPdfPage[] = []
  for (const [index, page] of pages.entries()) {
    const values = { page: String(index + 1), pages: String(pages.length) }
    const regions = expandExportRegions(rule.paper.regions, values)
    const watermark = { ...options.profile.watermark, text: expandExportRichText(options.profile.watermark.text, values) }
    const token = [...Object.values(regions).map(region => region.content), watermark.enabled ? watermark.text : '']
      .map(findExportVariable).find(Boolean)
    if (token) return { code: 'unknown-variable', path: token }
    const overlay = createExportPageOverlay(regions, watermark, rule.paper, page)
    if (!overlay) {
      finished.push(page)
      continue
    }
    entries.push({
      sourcePath: options.profile.name, outputPath, faceKey: 'front',
      render: prepareCardRender({
        document: overlay, instance: null, sourceFilePath: null,
        resourceRootPath: options.environment.projectResourceEnvironment?.rootPath ?? null,
        environment: options.environment,
      }),
    })
    finished.push({ ...page, placements: [...page.placements, { entryIndex: entries.length - 1, x: 0, y: 0, width: page.width, height: page.height }] })
  }
  return { entries, pdf: { outputPath, pages: finished } }
}

export async function prepareExportTask(options: PrepareExportTaskOptions): Promise<ExportPreparationResult> {
  const { profile, targets } = options
  const issues = validateExportProfile(profile)
  if (issues.length > 0) return { ok: false, issues }

  const documentPaths = matchExportDocuments(profile.documents, await options.source.list())
  const snapshots: ExportDocumentSnapshot[] = []
  const loadIssues: ExportTaskValidationIssue[] = []
  for (const path of documentPaths) {
    try {
      snapshots.push(await options.source.load(path))
    } catch (error) {
      loadIssues.push({
        code: 'document-unavailable',
        path,
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }
  if (loadIssues.length > 0) return { ok: false, issues: loadIssues }

  const cards: PlannedCard[] = []
  const planningIssues: ExportTaskValidationIssue[] = []
  for (const snapshot of snapshots) {
    try {
      for (const instance of projectionsFor(snapshot, profile)) {
        if (targets && !targets.some(target => isTarget(target, snapshot.sourcePath, instance))) continue
        const document = withImageWatermark(snapshot, instance, profile, options.environment.dictionary ?? null)
        if ('code' in document) {
          planningIssues.push(document)
          break
        }
        cards.push({
          instance,
          document: snapshot.document,
          sourcePath: snapshot.sourcePath,
          render: prepareCardRender({
            // 物体是裁切后的成品，图片要和面的尺寸对上，不带出血。
            document: profile.rule.kind === 'objects' ? { ...document, bleed: '0' } : document,
            instance,
            resourceRootPath: snapshot.resourceRootPath,
            sourceFilePath: snapshot.sourceFilePath,
            environment: options.environment,
          }),
        })
      }
    } catch (error) {
      planningIssues.push({
        code: 'document-unavailable',
        path: snapshot.sourcePath,
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }
  if (planningIssues.length > 0) return { ok: false, issues: planningIssues }

  const outputDirectory = targets?.length ? getPathDirectory(targets[0].folder) : profile.output.directory
  if (profile.rule.kind === 'pdf') {
    const planned = planPdf(options, cards, profile.rule)
    if ('code' in planned) return { ok: false, issues: [planned] }
    return { ok: true, plan: { profile, outputDirectory, ...planned } }
  }
  if (profile.rule.kind === 'objects') {
    const planned = await planObjects(options, cards, profile.rule)
    if ('code' in planned) return { ok: false, issues: [planned] }
    if (planned.entries.length === 0) return { ok: false, issues: [{ code: 'empty-plan' }] }
    return { ok: true, plan: { profile, outputDirectory, ...planned } }
  }
  const entries = planImages(options, cards, profile.rule)
  if ('code' in entries) return { ok: false, issues: [entries] }
  if (entries.length === 0) return { ok: false, issues: [{ code: 'empty-plan' }] }
  return { ok: true, plan: { profile, entries, outputDirectory } }
}
