import { normalizeKeySlug } from '../../../shared/model/keySlug'
import { formatPackageCoordinate, formatPackageQualifier, parsePackageQualifier, type PackageQualifier } from '../model/packageCoordinate'
import { findProjectIcon, type ProjectIconCatalogEntry } from './projectIconCatalog'
import type { ProjectFontRegistryEntry } from '../model/projectFontRegistry'
import { resolveProjectResourcePackage, type ProjectResourceEnvironment } from './projectResourceEnvironment'

type ResourceReferenceScope = 'current' | 'host' | 'package'
export type ResourceReferenceKind = 'font' | 'icon'

export type ResourceReference = {
  scope: ResourceReferenceScope
  /** `scope: 'package'` 时是引用里写的限定符：`作者/包名`（用最新版）或 `作者/包名@版本`。 */
  qualifier?: PackageQualifier
  kind: ResourceReferenceKind
  key: string
}

export type ResourceReferenceDiagnostic = {
  code: 'syntax-error' | 'scope-unavailable' | 'package-unavailable' | 'resource-unavailable'
  reference: string
  message: string
}

type ParsedResourceReference = {
  reference: ResourceReference | null
  diagnostics: readonly ResourceReferenceDiagnostic[]
}

export type ResolvedResource<T> = ParsedResourceReference & {
  environment: ProjectResourceEnvironment | null
  value: T | null
  /**
   * 这个包正在解开，所以现在还画不出东西 —— 但它不是缺包。真正的缺包会带诊断出来，
   * `pending` 只是"再等一下"。
   */
  pending?: true
}

export type ResourceReferenceResolutionOptions = {
  environment: ProjectResourceEnvironment
  hostEnvironment?: ProjectResourceEnvironment
  packageEnvironments?: ReadonlyMap<string, ProjectResourceEnvironment>
}

function normalizeTypedKey(kind: ResourceReferenceKind, value: string): string | null {
  if (kind === 'font') return normalizeKeySlug(value)
  const segments = value.split('/').map(normalizeKeySlug)
  return segments.length === 2 && segments.every(Boolean) ? segments.join('/') : null
}

/**
 * 引用写成 `限定符#类型:键`，取**第一个** `#`：`#` 之前是限定符，之后是正文。
 * 没有 `#` 就没有限定符（当前作用域）；限定符为空字符串表示宿主项目；
 * 非空限定符是 `作者/包名` 或 `作者/包名@版本` —— 坐标里的 `@` 与分段符 `#` 各司其职，
 * 正文里不会出现 `#`。
 */
export function parseResourceReference(source: string): ParsedResourceReference {
  const invalid = (message: string): ParsedResourceReference => ({
    reference: null,
    diagnostics: [{ code: 'syntax-error', reference: source, message }],
  })
  const value = source.trim()
  if (!value) return invalid('Resource reference is empty')

  const hash = value.indexOf('#')
  const body = value.slice(hash + 1)
  const separator = body.indexOf(':')
  if (separator <= 0) return invalid('Resource reference must use kind:key syntax')
  const kind = body.slice(0, separator).toLocaleLowerCase()
  if (kind !== 'font' && kind !== 'icon') return invalid('Resource reference type is unknown')
  const key = normalizeTypedKey(kind, body.slice(separator + 1).trim())
  if (!key) return invalid('Resource key is invalid')

  if (hash <= 0) return { reference: { scope: hash < 0 ? 'current' : 'host', kind, key }, diagnostics: [] }
  const qualifier = parsePackageQualifier(value.slice(0, hash))
  return qualifier
    ? { reference: { scope: 'package', qualifier, kind, key }, diagnostics: [] }
    : invalid('Resource reference must name a 作者/包名 or 作者/包名@版本 qualifier')
}

function formatResourceReference({ scope, qualifier, kind, key }: ResourceReference): string {
  const prefix = scope === 'current' ? '' : `${qualifier ? formatPackageQualifier(qualifier) : ''}#`
  return `${prefix}${kind}:${key}`
}

export function resolveResourceReferenceText<T extends string | ProjectFontRegistryEntry | ProjectIconCatalogEntry>(
  source: string,
  options: ResourceReferenceResolutionOptions,
): ResolvedResource<T> {
  const parsed = parseResourceReference(source)
  const { reference } = parsed
  if (!reference) return { ...parsed, environment: null, value: null }
  const unavailable = (
    code: ResourceReferenceDiagnostic['code'],
    message: string,
    environment: ProjectResourceEnvironment | null = null,
  ): ResolvedResource<T> => ({
    reference, environment, value: null,
    diagnostics: [{ code, reference: formatResourceReference(reference), message }],
  })

  let environment = reference.scope === 'current' ? options.environment : options.hostEnvironment
  if (reference.scope === 'package') {
    const pkg = reference.qualifier && resolveProjectResourcePackage(options.environment, reference.qualifier)
    if (!pkg) return unavailable('package-unavailable', 'Referenced package is not visible from the current environment')
    // 包在目录里就说明它是好的；只是还没解开，所以现在画不出东西，也不该报缺包。
    if (pkg.rootPath === null) return { ...parsed, environment: null, value: null, pending: true }
    environment = options.packageEnvironments?.get(formatPackageCoordinate(pkg.coordinate))
    if (!environment) return unavailable('scope-unavailable', 'Referenced package environment is not loaded')
  }
  if (!environment) return unavailable('scope-unavailable', 'Host project environment is unavailable')

  const [seriesKey = '', iconKey = ''] = reference.key.split('/')
  const value = reference.kind === 'font'
    ? Object.entries(environment.fonts).find(([key]) => key.toLocaleLowerCase() === reference.key.toLocaleLowerCase())?.[1]
    : findProjectIcon(environment.iconCatalog, seriesKey, iconKey)
  return value
    ? { ...parsed, environment, value: value as T }
    : unavailable('resource-unavailable', `Referenced ${reference.kind} is unavailable`, environment)
}

export function parseResourceReferenceList(
  source: string,
  kind: ResourceReferenceKind,
): (ParsedResourceReference & { source: string })[] {
  return source.split(';').map(value => value.trim()).filter(Boolean).map(candidate => {
    const lower = candidate.toLocaleLowerCase()
    const isReference = lower.startsWith(`${kind}:`) || lower.includes(`#${kind}:`)
    return { source: candidate, ...(isReference ? parseResourceReference(candidate) : { reference: null, diagnostics: [] }) }
  })
}
