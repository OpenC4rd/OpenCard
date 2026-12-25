/** 集市索引：把仓库里不可信的 `index.json` 读成有类型的条目。约定见 docs/素材包集市.md。 */
import { isRecord } from '../../../shared/model/record'
import { normalizeNetworkResourceUrl } from '../../network-resources/model/networkResourceCache'
import {
  comparePackageVersions,
  formatPackageCoordinate,
  formatPackageIdentity,
  parsePackageCoordinate,
} from '../../workspace/model/packageCoordinate'
import { isProjectCoverPath, normalizeProjectRelativeCoverPath } from '../../workspace/model/projectCover'
import type { OcVisual } from '../../../shared/ui/visual/visual.types'
import type { ResourcePackagePublicFont, ResourcePackagePublicIconSeries } from '../../workspace/model/resourcePackage'

export type MarketVersion = {
  /** `作者/包名@版本`，和归档自述的坐标同一种写法。 */
  coordinate: string
  version: string
  title: string
  description: string
  license: string
  /** 没有封面时为空串。 */
  coverUrl: string
  fonts: readonly ResourcePackagePublicFont[]
  iconSeries: readonly ResourcePackagePublicIconSeries[]
  url: string
  size: number
  sha256: string
  fingerprint: string
  /** ISO 时间；读不懂时为空串。 */
  publishedAt: string
  issue: number | null
  verified: boolean
}

export type MarketPackage = {
  /** 集市加包身份：两个集市里的同名包是两个条目。 */
  key: string
  repository: string
  /** `作者/包名`。 */
  identity: string
  contributor: string
  /** 从新到旧。 */
  versions: readonly MarketVersion[]
  /** 默认给用户的那一版：最高的稳定版，没有稳定版才是最高的预发布版。 */
  latest: MarketVersion
}

const DIGEST_PATTERN = /^[\da-f]{64}$/i

/** 封面；没有封面时用素材包图标。 */
export function packageCover({ coverUrl, title }: MarketVersion): OcVisual {
  return coverUrl ? { type: 'image', src: coverUrl, label: title } : { type: 'icon', icon: 'mdiPackageVariantClosed', iconTone: 'muted' }
}

export function marketIndexUrl(repository: string): string {
  return `https://raw.githubusercontent.com/${repository}/catalog/index.json`
}

export function marketSubmissionUrl(repository: string, coordinate: string): string {
  return `https://github.com/${repository}/issues/new?${new URLSearchParams({ template: 'package.yml', title: coordinate })}`
}

export function marketIssueUrl(repository: string, issue: number): string {
  return `https://github.com/${repository}/issues/${issue}`
}

function readText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function readRecords(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : []
}

function readCoverUrl(repository: string, value: unknown): string {
  const path = normalizeProjectRelativeCoverPath(value)
  if (!path || !isProjectCoverPath(path)) return ''
  return `https://raw.githubusercontent.com/${repository}/catalog/${path.split('/').map(encodeURIComponent).join('/')}`
}

/** 读出 `key` 和 `title`；没有标题就用 key。 */
function readResources(value: unknown): Array<{ key: string; title: string; source: Record<string, unknown> }> {
  return readRecords(value).flatMap(source => {
    const key = readText(source.key)
    return key ? [{ key, title: readText(source.title) || key, source }] : []
  })
}

function readVersion(repository: string, author: string, name: string, source: Record<string, unknown>): MarketVersion | null {
  const coordinate = parsePackageCoordinate(`${author}/${name}@${readText(source.version)}`)
  const url = normalizeNetworkResourceUrl(readText(source.url))
  const sha256 = readText(source.sha256)
  const fingerprint = readText(source.fingerprint)
  const size = Number(source.size)
  if (!coordinate || !url) return null
  if (!DIGEST_PATTERN.test(sha256) || !DIGEST_PATTERN.test(fingerprint) || !Number.isFinite(size) || size <= 0) return null
  const published = new Date(readText(source.publishedAt))
  return {
    coordinate: formatPackageCoordinate(coordinate),
    version: coordinate.version,
    title: readText(source.title) || coordinate.name,
    description: readText(source.description),
    license: readText(source.license),
    coverUrl: readCoverUrl(repository, source.cover),
    fonts: readResources(source.fonts).map(({ key, title }) => ({ key, title })),
    iconSeries: readResources(source.iconSeries).map(({ key, title, source: series }) => ({
      key, title, count: Math.max(0, Math.trunc(Number(series.count)) || 0),
    })),
    url,
    size,
    sha256: sha256.toLowerCase(),
    fingerprint: fingerprint.toLowerCase(),
    publishedAt: Number.isNaN(published.getTime()) ? '' : published.toISOString(),
    issue: Number.isInteger(source.issue) && Number(source.issue) > 0 ? Number(source.issue) : null,
    verified: source.verified === true,
  }
}

function isPrerelease(version: string): boolean {
  return version.split('+')[0]!.includes('-')
}

function readPackage(repository: string, source: Record<string, unknown>): MarketPackage | null {
  const versions = new Map<string, MarketVersion>()
  for (const candidate of readRecords(source.versions)) {
    const version = readVersion(repository, readText(source.author), readText(source.name), candidate)
    if (version && !versions.has(version.version)) versions.set(version.version, version)
  }
  const sorted = [...versions.values()].sort((left, right) => comparePackageVersions(right.version, left.version))
  const latest = sorted.find(({ version }) => !isPrerelease(version)) ?? sorted[0]
  if (!latest) return null
  const identity = formatPackageIdentity(parsePackageCoordinate(latest.coordinate)!)
  return {
    key: `${repository}:${identity}`, repository, identity, contributor: readText(source.contributor), versions: sorted, latest,
  }
}

/** 读不懂的包和版本各自跳过；整份都不是索引时返回 null。 */
export function normalizeMarketIndex(repository: string, value: unknown): MarketPackage[] | null {
  if (!isRecord(value) || !Array.isArray(value.packages)) return null
  const packages = new Map<string, MarketPackage>()
  for (const source of readRecords(value.packages)) {
    const pkg = readPackage(repository, source)
    if (pkg && !packages.has(pkg.key)) packages.set(pkg.key, pkg)
  }
  return [...packages.values()]
}

/** 每个词都要能在名称、作者、包名、说明或公开资源的名称里找到，不分大小写。 */
export function matchesMarketQuery({ identity, latest }: MarketPackage, query: string): boolean {
  const text = [identity, latest.title, latest.description, ...[...latest.fonts, ...latest.iconSeries].map(({ title }) => title)]
    .join('\n').toLowerCase()
  return query.toLowerCase().split(/\s+/).every(word => text.includes(word))
}

/** 比手上这一版更新的那个版本；几个集市都有时取最高的。 */
export function findMarketUpdate(packages: readonly MarketPackage[], coordinate: string): MarketVersion | null {
  const owned = parsePackageCoordinate(coordinate)
  if (!owned) return null
  const identity = formatPackageIdentity(owned)
  let newest: MarketVersion | null = null
  for (const pkg of packages) {
    if (pkg.identity === identity && comparePackageVersions(pkg.latest.version, newest?.version ?? owned.version) > 0) newest = pkg.latest
  }
  return newest
}
