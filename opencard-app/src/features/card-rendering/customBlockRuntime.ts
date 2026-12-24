import { isBlockContainer } from '../../entities/card/tree'
import {
  createSimpleContainerBlock,
  getBlockProperty,
  type CardBlock,
  type CardDocument,
  type CustomBlock,
  type FlowContainerBlock,
  type SimpleContainerBlock,
} from '../../entities/card/model'
import { toRaw } from 'vue'
import {
  getTypePropertyEditorSchema,
  resolvePropertyEditorSchema,
  type EditorPropertyDefinition,
} from '../../entities/card/schema'
import { isRecord } from '../../shared/model/record'
import { projectResourceScopeIdentity, resolveProjectResourcePackage, type ProjectResourceEnvironment } from '../workspace/services/projectResourceEnvironment'
import { formatPackageCoordinate, parsePackageQualifier } from '../workspace/model/packageCoordinate'
import { referenceSyntaxIsValid } from '../workspace/model/scopedResourcePath'

export const CUSTOM_BLOCK_MAX_DEPTH = 32
const CUSTOM_BLOCK_MAX_NODES = 10_000

type ContainerBlock = SimpleContainerBlock | FlowContainerBlock
type PublicFields = Readonly<Record<string, EditorPropertyDefinition>>

export type OcBlockDocument = {
  type: 'ocblock'
  block: ContainerBlock
  publicFields: PublicFields
}

export type CustomBlockSource = {
  scope: string
  document: OcBlockDocument
}

export type CustomBlockSourceCatalog = {
  scopes?: ReadonlyMap<string, ProjectResourceEnvironment>
  resolve: (source: string, scope: string) => CustomBlockSource | null
}

export function createProjectCustomBlockCatalog(
  environment: ProjectResourceEnvironment,
): CustomBlockSourceCatalog {
  const scopes = new Map([environment, ...environment.packageEnvironments?.values() ?? []]
    .map(scope => [scope.namespace, scope] as const))

  function targetEnvironment(source: string, current: ProjectResourceEnvironment) {
    const separator = source.indexOf('#')
    if (separator <= 0) return separator < 0 ? current : environment
    const qualifier = parsePackageQualifier(source.slice(0, separator))
    const pkg = qualifier && resolveProjectResourcePackage(environment, qualifier)
    return pkg ? environment.packageEnvironments?.get(formatPackageCoordinate(pkg.coordinate)) : undefined
  }

  return {
    scopes,
    resolve(source, scope) {
      if (!referenceSyntaxIsValid(source)) return null
      const target = targetEnvironment(source, scopes.get(scope) ?? environment)
      if (!target?.rootPath) return null
      const path = source.trim().replace(/^[^#]*#/, '').replace(/^\//, '')
      const document = target.readCustomBlockSource?.(path)
      return document ? { scope: target.namespace, document } : null
    },
  }
}

export type CustomBlockRuntimeDescriptor = {
  id: string
  source: string
  state: 'ready' | 'source-unavailable' | 'limited'
}

type MaterializeCustomBlocksOptions = {
  catalog: CustomBlockSourceCatalog
  maxDepth?: number
  maxNodes?: number
}

const publicFieldForbidden = new Set(['type', 'id', 'children', 'additionalfielddefinition'])

const hasField = (block: object, fieldKey: string) => Object.prototype.hasOwnProperty.call(block, fieldKey)

function clone<T>(value: T): T {
  function unwrap(input: unknown): unknown {
    const raw = toRaw(input as object)
    if (Array.isArray(raw)) return raw.map(unwrap)
    if (raw && typeof raw === 'object') {
      return Object.fromEntries(Object.entries(raw).map(([key, entry]) => [key, unwrap(entry)]))
    }
    return raw
  }
  return structuredClone(unwrap(value)) as T
}

/** 容器自己能公开的字段。 */
export function createOcBlockPublicFields(block: ContainerBlock): PublicFields {
  const { fields } = resolvePropertyEditorSchema(block as unknown as Record<string, unknown>)
  return Object.fromEntries(Object.entries(fields).filter(([fieldKey, definition]) => (
    hasField(block, fieldKey) && !publicFieldForbidden.has(fieldKey.toLocaleLowerCase()) && !definition.nonOverridable
  )))
}

export function parseOcBlock(value: unknown): OcBlockDocument | null {
  if (!isRecord(value) || value.type !== 'ocblock' || !isRecord(value.block)) return null
  if (value.block.type !== 'simple-container-block' && value.block.type !== 'flow-container-block') return null
  const block = clone(value.block) as ContainerBlock
  const native = createOcBlockPublicFields(block)
  return {
    type: 'ocblock',
    block,
    publicFields: Object.fromEntries(Object.entries(isRecord(value.publicFields) ? value.publicFields : {})
      .filter(([fieldKey, candidate]) => hasField(native, fieldKey) && isRecord(candidate))
      .map(([fieldKey, candidate]) => [fieldKey, { ...native[fieldKey], ...candidate as object } as EditorPropertyDefinition])),
  }
}

export function resolveCustomBlockPublicFields(
  block: CustomBlock,
  catalog: CustomBlockSourceCatalog | undefined,
  scope = 'project',
): PublicFields {
  return catalog?.resolve(block.source, scope)?.document.publicFields ?? {}
}

export function createOcBlockDocument(block: ContainerBlock, publicFields: PublicFields): OcBlockDocument {
  return { type: 'ocblock', block: clone(block), publicFields: clone(publicFields) }
}

export function serializeOcBlock(document: OcBlockDocument): string {
  return `${JSON.stringify(document, null, 2)}\n`
}

/** 没有前缀就是宿主文档自己的块，id 原样保留。 */
function runtimeId(prefix: string, id: string, fallback: string): string {
  return prefix ? `${prefix}/${id.trim() || fallback}` : id
}

function copyFields(target: object, source: object, fieldKeys: readonly string[]): void {
  for (const fieldKey of fieldKeys) {
    ;(target as Record<string, unknown>)[fieldKey] = clone((source as Record<string, unknown>)[fieldKey])
  }
}

function fallbackContainer(block: CustomBlock): SimpleContainerBlock {
  const fallback = createSimpleContainerBlock({
    id: block.id,
    name: getBlockProperty<string>(block, 'name') ?? 'Custom Block',
  })
  copyFields(fallback, block, Object.keys(getTypePropertyEditorSchema('simple-container-block'))
    .filter(fieldKey => !['children', 'type', 'id'].includes(fieldKey) && hasField(block, fieldKey)))
  return fallback
}

type MaterializeState = {
  readonly catalog: CustomBlockSourceCatalog
  readonly hostScope: string
  readonly maxDepth: number
  readonly maxNodes: number
  nodes: number
  descriptors: Map<string, CustomBlockRuntimeDescriptor>
  resourceScopes: Map<string, ProjectResourceEnvironment>
}

function bindFields(block: CardBlock, scope: string, state: MaterializeState, fields?: readonly string[]) {
  const environment = state.catalog.scopes?.get(scope)
  if (!environment) return
  if (fields) for (const field of fields) state.resourceScopes.set(projectResourceScopeIdentity(block.id, field), environment)
  else if (scope !== state.hostScope) state.resourceScopes.set(projectResourceScopeIdentity(block.id, '*'), environment)
}

function materializeBlock(
  block: CardBlock,
  scope: string,
  prefix: string,
  depth: number,
  state: MaterializeState,
): CardBlock {
  const overLimit = state.nodes >= state.maxNodes
  if (!overLimit) state.nodes += 1

  if (block.type === 'custom-block') {
    const id = runtimeId(prefix, block.id, 'custom-block')
    const describe = (status: CustomBlockRuntimeDescriptor['state']) => state.descriptors.set(id, { id, source: block.source, state: status })
    // 超出数量上限就不再去找来源：找一次就会去读一次文件。
    const source = overLimit ? null : state.catalog.resolve(block.source, scope)
    if (!source || depth >= state.maxDepth) {
      describe(source || overLimit ? 'limited' : 'source-unavailable')
      return fallbackContainer({ ...block, id })
    }

    const template = source.document.block
    const next = {
      ...template,
      id,
      name: getBlockProperty<string>(block, 'name')?.trim() || getBlockProperty<string>(template, 'name'),
    } as unknown as ContainerBlock
    const overrides = Object.keys(source.document.publicFields).filter(fieldKey => hasField(block, fieldKey))
    copyFields(next, block, overrides)
    describe('ready')
    const result = materializeContainer(next, source.scope, id, depth + 1, state)
    bindFields(result, scope, state, overrides)
    return result
  }

  if (overLimit) return clone(block)
  if (isBlockContainer(block)) {
    return materializeContainer({ ...block, id: runtimeId(prefix, block.id, 'container') }, scope, prefix, depth, state)
  }
  const result = { ...clone(block), id: runtimeId(prefix, block.id, 'block') }
  bindFields(result, scope, state)
  return result
}

function materializeContainer<T extends ContainerBlock>(
  block: T,
  scope: string,
  prefix: string,
  depth: number,
  state: MaterializeState,
): T {
  const result = clone(block)
  bindFields(result, scope, state)
  result.children = []
  for (const [index, child] of block.children.entries()) {
    if (state.nodes >= state.maxNodes) break
    result.children.push({
      block: materializeBlock(child.block, scope, prefix, depth, state),
      location: { ...clone(child.location), id: runtimeId(prefix, child.location.id, `location-${index}`) },
    } as never)
  }
  return result
}

export function materializeCustomBlocks(
  document: CardDocument,
  options: MaterializeCustomBlocksOptions,
  scope = 'project',
) {
  const state: MaterializeState = {
    catalog: options.catalog, hostScope: scope,
    maxDepth: options.maxDepth ?? CUSTOM_BLOCK_MAX_DEPTH,
    maxNodes: options.maxNodes ?? CUSTOM_BLOCK_MAX_NODES,
    nodes: 0,
    descriptors: new Map(), resourceScopes: new Map(),
  }
  const nextDocument = clone(document)
  for (const face of Object.values(nextDocument.faces)) {
    for (const child of face.children) child.block = materializeBlock(child.block, scope, '', 0, state)
  }
  return { document: nextDocument, descriptors: state.descriptors, resourceScopes: state.resourceScopes }
}
