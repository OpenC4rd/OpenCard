/** 卡牌文档：读、改、检查、画出来。 */
import type { CardDocument, CardFaceKey, CardInstanceRecord } from '../../entities/card/model'
import { parseCardDocument, renewCardDocumentId, stringifyCardDocument } from '../../entities/card/storage'
import { normalizePath } from '../../shared/model/filePath'
import { isRecord } from '../../shared/model/record'
import { taskScheduler } from '../../utils/taskScheduler'
import type { CardPipelineIssue } from '../card-rendering/cardPipelineIssue'
import { resolveCustomBlockPublicFields } from '../card-rendering/customBlockRuntime'
import { renderFaceToPng } from '../card-rendering/export/renderFaceToPng'
import { createCanvasAssetStore } from '../card-rendering/painter/canvasAssetStore'
import { prepareCardRender, type CardRenderEnvironment, type PreparedCardRender } from '../card-rendering/renderPipeline'
import { validateTextFit } from '../card-rendering/validateTextFit'
import { resolveProjectDictionary } from '../workspace/model/projectDictionary'
import { fileSystemService } from '../workspace/services/fileSystemService'
import { composeExportPage } from '../exporting/composeExportPage'
import { createDefaultOpenCardContent } from '../workspace/store/editorSessionManager'
import { applyCardOperations, OPERATIONS_SCHEMA } from './cardOperations'
import { createProjectFile, editProjectText, projectRelativePath, readProjectText, type McpHost } from './mcpHost'
import { defineTool, findSchemaProblem, McpToolError, type McpImage, type McpSchema, type McpTool } from './mcpTool'

const BLUEPRINT = 'blueprint'
const MAX_IMAGES = 12
const DEFAULT_DPI = 144
const DEFAULT_CARD_PAGE = 100
const MAX_SHEET_IMAGES = 120
/** 总览图长边的像素数；再大模型看到的也是缩过的。 */
const SHEET_PIXELS = 2000
const SHEET_GAP = 2

const pathSchema: McpSchema = { type: 'string', description: 'Project-relative path of an .ocdocument file.' }
const languageSchema: McpSchema = {
  type: 'string',
  description: 'Dictionary language to resolve text in, e.g. "en". Omit for the language OpenCard shows.',
}

type IssueSummary = { problem: string; where: string; detail?: unknown; cards: string[]; cardCount: number }

export function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let start = 0; start < bytes.length; start += 0x8000) binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000))
  return btoa(binary)
}

/** 同一处问题在每张牌上都会出现一次，合成一条。 */
function summarizeIssues(entries: readonly { card: string; issues: readonly CardPipelineIssue[] }[]): IssueSummary[] {
  const summaries = new Map<string, IssueSummary>()
  for (const { card, issues } of entries) {
    for (const { type, location, token, parameters } of issues) {
      const problem = type.replace('card-designer.', '')
      const where = [location.faceKey, location.blockId ?? location.owner.kind, location.fieldKey].filter(Boolean).join(' ')
      const detail = token ?? parameters
      const key = JSON.stringify([problem, where, detail])
      const summary = summaries.get(key) ?? { problem, where, ...(detail === undefined ? {} : { detail }), cards: [], cardCount: 0 }
      summaries.set(key, summary)
      if (summary.cards.includes(card)) continue
      summary.cardCount += 1
      if (summary.cards.length < 5) summary.cards.push(card)
    }
  }
  return [...summaries.values()]
}

/** 只留这次改动带来的问题：同一张卡或母版上早就有的不再重复。 */
function newIssues(
  before: Awaited<ReturnType<typeof collectIssues>>,
  after: Awaited<ReturnType<typeof collectIssues>>,
): Awaited<ReturnType<typeof collectIssues>> {
  const keyOf = (card: string, { type, location, token, parameters }: CardPipelineIssue) =>
    JSON.stringify([card, type, location.faceKey, location.blockId, location.fieldKey, token ?? parameters])
  const known = new Set(before.flatMap(({ card, issues }) => issues.map(issue => keyOf(card, issue))))
  return after.map(({ card, issues }) => ({
    card,
    issues: issues.filter(issue => !known.has(keyOf(card, issue)) && !known.has(keyOf(BLUEPRINT, issue))),
  }))
}

/** 去掉写不了也用不上的内部字段。 */
function compact<T>(value: T): T {
  return JSON.parse(JSON.stringify(value, (key, item: unknown) => {
    if (!isRecord(item) || (key !== 'location' && item.type !== 'card-instance')) return item
    const { type: _type, ...rest } = item
    if (key === 'location') delete rest.id
    return rest
  })) as T
}

function parseDocument(path: string, content: string): CardDocument {
  try {
    return parseCardDocument(JSON.parse(content))
  } catch {
    throw new McpToolError(`${path} is not a readable card document`)
  }
}

/** 把一样大的卡面排成接近正方形的一张。 */
function sheetLayout(count: number, width: number, height: number) {
  const columns = Math.min(count, Math.ceil(Math.sqrt((count * height) / width)))
  const [cellWidth, cellHeight] = [width + SHEET_GAP, height + SHEET_GAP]
  return {
    columns,
    width: columns * cellWidth + SHEET_GAP,
    height: Math.ceil(count / columns) * cellHeight + SHEET_GAP,
    placements: Array.from({ length: count }, (_, entryIndex) => ({
      entryIndex,
      x: SHEET_GAP + (entryIndex % columns) * cellWidth,
      y: SHEET_GAP + Math.floor(entryIndex / columns) * cellHeight,
      width,
      height,
    })),
    cropMarks: [],
  }
}

function documentPath(host: McpHost, input: string): string {
  const path = projectRelativePath(host, input)
  if (!path.toLowerCase().endsWith('.ocdocument')) throw new McpToolError(`"${input}" is not an .ocdocument file`)
  return path
}

function renderEnvironment(host: McpHost, language: string | undefined): Readonly<CardRenderEnvironment> {
  const environment = host.project.renderEnvironment.value
  if (language === undefined) return environment
  const dictionary = host.project.projectDictionary.value ?? {}
  const { values, warning } = resolveProjectDictionary({ ...dictionary, active: language })
  if (warning || !language)
    throw new McpToolError(
      `The dictionary has no language "${language}"; available: ${Object.keys(dictionary.languages ?? {}).join(', ') || 'none'}`,
    )
  return { ...environment, dictionary: values }
}

function findCard(document: CardDocument, id: string): CardInstanceRecord | null {
  if (id === BLUEPRINT) return null
  const card = document.instances.find(candidate => candidate.id === id)
  if (!card) throw new McpToolError(`No card with id "${id}"; use "${BLUEPRINT}" for the blueprint`)
  return card
}

/** 第一遍让用到的字体、图片开始加载，等它们到了再正式准备一遍。 */
async function prepareCards(
  host: McpHost,
  path: string,
  document: CardDocument,
  cards: readonly (CardInstanceRecord | null)[],
  language: string | undefined,
): Promise<{ card: string; render: PreparedCardRender }[]> {
  const prepare = async () => {
    const environment = renderEnvironment(host, language)
    const prepared: { card: string; render: PreparedCardRender }[] = []
    await taskScheduler.forEach(cards, instance => {
      prepared.push({
        card: instance?.id ?? BLUEPRINT,
        render: prepareCardRender({
          document,
          instance,
          environment,
          resourceRootPath: normalizePath(host.project.resolveProjectPath('')),
          sourceFilePath: normalizePath(host.project.resolveProjectPath(path)),
        }),
      })
    })
    return prepared
  }
  await prepare()
  await host.project.projectResourceEnvironment.value.waitForResources?.()
  return await prepare()
}

function renderIssues(prepared: Awaited<ReturnType<typeof prepareCards>>): { card: string; issues: CardPipelineIssue[] }[] {
  return prepared.map(({ card, render }) => ({
    card,
    issues: [...render.issues, ...validateTextFit(render.document, card === BLUEPRINT ? null : card, render.resources)],
  }))
}

async function collectIssues(host: McpHost, path: string, document: CardDocument, language?: string) {
  return renderIssues(await prepareCards(host, path, document, [null, ...document.instances], language))
}

async function readOperations(file: string): Promise<unknown[]> {
  let operations: unknown
  try {
    operations = JSON.parse(await fileSystemService.readFile(normalizePath(file)))
  } catch (error) {
    throw new McpToolError(`Could not read ${file} as JSON: ${error instanceof Error ? error.message : String(error)}`)
  }
  const problem = findSchemaProblem({ type: 'array', minItems: 1 }, operations, 'operationsFile')
  if (problem) throw new McpToolError(problem)
  return operations as unknown[]
}

export function createDocumentTools(host: McpHost): McpTool[] {
  return [
    defineTool<{ path: string; cards?: string[]; offset?: number; limit?: number }>({
      name: 'read_document',
      title: 'Read card document',
      readOnly: true,
      description:
        'Read a card document: size, both faces with their block tree, and its cards with overrides. ' +
        'Large decks come in pages; the result says how many cards there are.',
      properties: {
        path: pathSchema,
        cards: { type: 'array', items: { type: 'string' }, description: 'Only these card ids.' },
        offset: { type: 'integer', minimum: 0 },
        limit: {
          type: 'integer',
          minimum: 0,
          maximum: 1000,
          description: `Cards to return, default ${DEFAULT_CARD_PAGE}. 0 for the design only.`,
        },
      },
      required: ['path'],
      run: async ({ path: input, cards, offset = 0, limit = DEFAULT_CARD_PAGE }) => {
        const path = documentPath(host, input)
        const { instances, ...document } = parseDocument(path, await readProjectText(host, path))
        const selected = cards ? cards.map(id => findCard({ ...document, instances }, id)) : instances.slice(offset, offset + limit)
        return { data: compact({ ...document, cards: selected, cardCount: instances.length }) }
      },
    }),
    defineTool<{ path: string; from?: string; name?: string; width?: number; height?: number }>({
      name: 'create_document',
      title: 'Create card document',
      description:
        'Create a card document with an empty front and back, or a copy of another one, e.g. to restyle a deck. ' +
        'Never overwrites a file. Continue with edit_document.',
      properties: {
        path: pathSchema,
        from: { type: 'string', description: 'Project-relative path of the .ocdocument to copy, with all its cards.' },
        name: { type: 'string' },
        width: { type: 'number', minimum: 1, description: 'Millimetres, default 63.' },
        height: { type: 'number', minimum: 1, description: 'Millimetres, default 88.' },
      },
      required: ['path'],
      run: async ({ path: input, from, name, width, height }) => {
        const path = documentPath(host, input)
        if (await fileSystemService.fileExists(host.project.resolveProjectPath(path))) throw new McpToolError(`${path} already exists`)
        const source = from === undefined ? undefined : documentPath(host, from)
        const content = source === undefined
          ? createDefaultOpenCardContent(path.split('/').pop()!)
          : renewCardDocumentId(await readProjectText(host, source))
        const { document } = applyCardOperations(parseDocument(source ?? path, content), [
          { op: 'set_document', fields: { ...(name ? { name } : {}), ...(width ? { width } : {}), ...(height ? { height } : {}) } },
        ])
        await createProjectFile(host, path, stringifyCardDocument(document))
        return { data: compact({ path, faces: document.faces, cardCount: document.instances.length }) }
      },
    }),
    defineTool<{ path: string; operations?: unknown[]; operationsFile?: string }>({
      name: 'edit_document',
      title: 'Edit card document',
      destructive: true,
      description:
        'Change a card document with a batch of operations and save it. Returns the new blocks and cards and the rendering problems ' +
        'this change caused. For many cards write the operations to a JSON file with a script and pass operationsFile. ' +
        'An open document updates live in OpenCard and one call is one undo step. Render cards afterwards to check the look.',
      properties: {
        path: pathSchema,
        operations: OPERATIONS_SCHEMA,
        operationsFile: { type: 'string', description: 'Instead of operations: absolute path of a JSON file holding that same array.' },
      },
      required: ['path'],
      run: async ({ path: input, operations: inline, operationsFile }) => {
        const path = documentPath(host, input)
        if ((inline === undefined) === (operationsFile === undefined)) throw new McpToolError('Pass either operations or operationsFile')
        const operations = inline ?? await readOperations(operationsFile!)
        let before: CardDocument | undefined
        let result: ReturnType<typeof applyCardOperations> | undefined
        const catalog = host.project.renderEnvironment.value.customBlockCatalog
        const saved = await editProjectText(host, path, content => {
          before = parseDocument(path, content)
          result = applyCardOperations(before, operations, {
            publicFields: block => resolveCustomBlockPublicFields(block, catalog),
          })
          return stringifyCardDocument(result.document)
        })
        const problems = newIssues(await collectIssues(host, path, before!), await collectIssues(host, path, result!.document))
        const cardCount = result!.document.instances.length
        return { data: { ...saved, created: result!.created, cardCount, problems: summarizeIssues(problems) } }
      },
    }),
    defineTool<{ path: string; language?: string }>({
      name: 'check_document',
      title: 'Check card document',
      readOnly: true,
      description:
        'List rendering problems of the blueprint and every card: broken bindings, missing dictionary keys, missing files, ' +
        'invalid values, text that does not fit its text block. ' +
        'Icons and images inside rich text, and text that collides with other blocks, are not checked; render to see them.',
      properties: { path: pathSchema, language: languageSchema },
      required: ['path'],
      run: async ({ path: input, language }) => {
        const path = documentPath(host, input)
        const document = parseDocument(path, await readProjectText(host, path))
        return { data: { problems: summarizeIssues(await collectIssues(host, path, document, language)) } }
      },
    }),
    defineTool<{ path: string; cards?: string[]; faces?: CardFaceKey[]; dpi?: number; language?: string; sheet?: boolean }>({
      name: 'render_cards',
      title: 'Render cards',
      readOnly: true,
      description: `See cards as images, drawn exactly as OpenCard exports them. At most ${MAX_IMAGES} images per call. Look at the ` +
        'result after design changes, and use sheet to check a whole deck at a glance.',
      properties: {
        path: pathSchema,
        cards: {
          type: 'array',
          minItems: 1,
          items: { type: 'string' },
          description: `Card ids; "${BLUEPRINT}" (default) is the shared design. With sheet the default is every exported card.`,
        },
        faces: { type: 'array', minItems: 1, items: { type: 'string', enum: ['front', 'back'] }, description: 'Default ["front"].' },
        dpi: { type: 'integer', minimum: 36, maximum: 600, description: `Default ${DEFAULT_DPI}; raise it to inspect fine details.` },
        sheet: { type: 'boolean', description: `Put up to ${MAX_SHEET_IMAGES} faces side by side in one overview image.` },
        language: languageSchema,
      },
      required: ['path'],
      run: async ({ path: input, cards: requested, faces = ['front'], dpi = DEFAULT_DPI, language, sheet = false }) => {
        const path = documentPath(host, input)
        const document = parseDocument(path, await readProjectText(host, path))
        const exported = document.instances.filter(card => card.excludeFromExport !== 'true').map(card => card.id)
        const cards = requested ?? (sheet && exported.length > 0 ? exported : [BLUEPRINT])
        const limit = sheet ? MAX_SHEET_IMAGES : MAX_IMAGES
        if (cards.length * faces.length > limit)
          throw new McpToolError(`At most ${limit} images per call, got ${cards.length * faces.length}; name fewer cards`)
        const prepared = await prepareCards(
          host,
          path,
          document,
          cards.map(id => findCard(document, id)),
          language,
        )
        const assets = createCanvasAssetStore()
        const drawn: Uint8Array[] = []
        const order: string[] = []
        const { width, height, bleed = 0 } = prepared[0]!.render.document.faces.front
        const layout = sheetLayout(cards.length * faces.length, width + bleed * 2, height + bleed * 2)
        const drawDpi = sheet ? Math.min(dpi, (SHEET_PIXELS * 25.4) / Math.max(layout.width, layout.height)) : dpi
        try {
          for (const { card, render } of prepared) {
            for (const face of faces) {
              const bytes = await renderFaceToPng(render.document.faces[face], { dpi: drawDpi, resourceContext: render.resources, assets })
              if (bytes.length === 0) throw new McpToolError(`Could not draw the ${face} of "${card}"`)
              drawn.push(bytes)
              order.push(`${card} ${face}`)
            }
          }
        } finally {
          assets.clear()
        }
        // 换字体不影响这台电脑上看到的样子，留给 check_document 说
        const problems = summarizeIssues(renderIssues(prepared)).filter(({ problem }) => problem !== 'resource.system-font')
        const images: McpImage[] = sheet
          ? [{ data: toBase64((await composeExportPage(layout, new Map(drawn.entries()), drawDpi, new AbortController().signal)).jpeg),
            mimeType: 'image/jpeg' }]
          : drawn.map(bytes => ({ data: toBase64(bytes), mimeType: 'image/png' }))
        return {
          data: { ...(sheet ? { columns: layout.columns } : {}), images: order, problems },
          images,
        }
      },
    }),
  ]
}
