/**
 * 模块说明：
 * - 组装项目图标目录，并按需产出项目图标的绘制样式
 * 职责边界：
 * - 只做纯数据组装与样式计算 不访问文件系统、不测量图标尺寸
 */
import type { ProjectIcon, ProjectIconSeries } from '../model/projectIcons'
import { resolveDictionaryText } from '../model/projectDictionary'
import { iconSize, iconSourceRect, type IconSize } from '../../../shared/model/iconGeometry'
import type { ProjectIconRenderer } from '../../../shared/ui/visual/projectIconStyle'

/**
 * The catalog is plain data, and carries no sizes. An icon's natural size belongs to its file: a
 * style function that is about to paint one icon asks for it through `requestDimensions` and falls
 * back to a square box until the answer arrives. Building the catalog therefore never touches the
 * file system, and opening a project costs nothing per icon.
 */
export type ProjectIconCatalogEntry = ProjectIcon & {
  seriesKey: string
  src: string
  readDimensions?: ProjectIconDimensionReader
}

/** A set has no image of its own: every icon owns exactly one file. */
export type ProjectIconSeriesRuntime = {
  name: string
  key: string
}

export type ProjectIconCatalog = {
  series: readonly ProjectIconSeriesRuntime[]
  entries: readonly ProjectIconCatalogEntry[]
  /** Case-insensitive runtime indexes. Optional only for hand-authored test catalogs. */
  seriesByKey?: ReadonlyMap<string, ProjectIconSeriesRuntime>
  entriesByIdentity?: ReadonlyMap<string, ProjectIconCatalogEntry>
}

/**
 * Reads an entry's natural size, or `undefined` while it is still unknown.
 *
 * The catalog cannot hold the size: a catalog published through `ref` is deeply reactive and its
 * entries are readonly, and the size is a fact about the file rather than about the authored set. So
 * the size lives beside the catalog, and this is how a style function reaches it. Reading it is also
 * what makes the requesting consumer re-run once the size arrives.
 */
export type ProjectIconDimensionReader = (entry: ProjectIconCatalogEntry) => { width: number, height: number } | undefined

export const EMPTY_PROJECT_ICON_CATALOG: ProjectIconCatalog = {
  series: [],
  entries: [],
  seriesByKey: new Map(),
  entriesByIdentity: new Map(),
}

export function projectIconIdentity(seriesKey: string, iconKey: string): string {
  return `${seriesKey.toLowerCase()}\u0000${iconKey.toLowerCase()}`
}

export function buildProjectIconCatalog(
  seriesList: readonly ProjectIconSeries[] | null | undefined,
  resolveAssetSrc: (source: string) => string,
  readDimensions?: ProjectIconDimensionReader,
): ProjectIconCatalog {
  const series = seriesList ?? []
  const runtimeSeries: ProjectIconSeriesRuntime[] = series.map(item => ({ name: item.name, key: item.key }))
  const entries: ProjectIconCatalogEntry[] = []

  for (const item of series) {
    for (const icon of item.icons) {
      let cachedSrc: string | undefined
      entries.push({
        ...icon,
        seriesKey: item.key,
        get src() {
          if (cachedSrc === undefined) {
            cachedSrc = resolveAssetSrc(icon.source)
          }
          return cachedSrc
        },
        ...(readDimensions ? { readDimensions } : {}),
      })
    }
  }

  return {
    series: runtimeSeries,
    entries,
    seriesByKey: new Map(runtimeSeries.map(item => [item.key.toLowerCase(), item])),
    entriesByIdentity: new Map(entries.map(entry => [projectIconIdentity(entry.seriesKey, entry.iconKey), entry])),
  }
}

export function findProjectIconSeries(
  catalog: ProjectIconCatalog | null | undefined,
  seriesKey: string,
): ProjectIconSeriesRuntime | null {
  return catalog?.seriesByKey?.get(seriesKey.toLowerCase())
    ?? catalog?.series.find(series => series.key.toLowerCase() === seriesKey.toLowerCase())
    ?? null
}

export function findProjectIcon(
  catalog: ProjectIconCatalog | null | undefined,
  seriesKey: string,
  iconKey: string,
): ProjectIconCatalogEntry | null {
  const identity = projectIconIdentity(seriesKey, iconKey)
  return catalog?.entriesByIdentity?.get(identity)
    ?? catalog?.entries.find(entry => projectIconIdentity(entry.seriesKey, entry.iconKey) === identity)
    ?? null
}


function knownSize(measured: IconSize | undefined): IconSize | undefined {
  return measured !== undefined
    && Number.isInteger(measured.width) && Number.isInteger(measured.height)
    && measured.width > 0 && measured.height > 0
    ? measured
    : undefined
}

/**
 * The size to paint with: the crop's own size for a sprite, otherwise whatever the reader knows, or a
 * square box for an icon nobody has measured yet (which is also what a square icon resolves to).
 * `sheet` is the whole file a crop is cut from; reading it is what asks for the file's size.
 */
function displayDimensions(
  entry: ProjectIconCatalogEntry,
  readDimensions?: ProjectIconDimensionReader,
): { width: number, height: number, sheet?: IconSize } {
  const file = knownSize(readDimensions?.(entry))
  const size = iconSize(entry, file) ?? { width: 1, height: 1 }
  return { ...size, ...(file ? { sheet: file } : {}) }
}

/**
 * Where a crop sits inside its sheet, as the background sizing that shows exactly that rectangle in the
 * icon's box. Until the sheet's size is known the whole file is shown, which a measured sheet replaces.
 */
function cropPlacement(entry: ProjectIconCatalogEntry, sheet?: IconSize): { size: string, position: string } {
  if (!entry.crop || !sheet) return { size: '100% 100%', position: 'center' }
  const crop = iconSourceRect(entry, sheet)
  const percent = (offset: number, extent: number, whole: number) => whole === extent ? 0 : (offset / (whole - extent)) * 100
  return {
    size: `${(sheet.width / crop.w) * 100}% ${(sheet.height / crop.h) * 100}%`,
    position: `${percent(crop.x, crop.w, sheet.width)}% ${percent(crop.y, crop.h, sheet.height)}%`,
  }
}

function createProjectIconPaint(entry: ProjectIconCatalogEntry, sheet?: IconSize): Record<string, string> {
  const image = `url(${JSON.stringify(entry.src)})`
  const placement = cropPlacement(entry, sheet)
  return entry.tint === 'context'
    ? {
        '--oc-project-icon-mask-image': image,
        '--oc-project-icon-mask-size': placement.size,
        '--oc-project-icon-mask-position': placement.position,
        '--oc-project-icon-background-color': 'currentColor',
      }
    : {
        '--oc-project-icon-background-image': image,
        '--oc-project-icon-background-size': placement.size,
        '--oc-project-icon-background-position': placement.position,
      }
}

function rendererOf(entry: ProjectIconCatalogEntry): ProjectIconRenderer {
  return entry.tint === 'context' ? 'mask' : 'image'
}

/**
 * Emits the shared contract every project icon paints through: the box the paint maps onto, the
 * paint itself. A context-tinted icon paints `currentColor` through its own alpha;
 * an original icon keeps its own colors.
 */
function createProjectIconRenderStyle(
  entry: ProjectIconCatalogEntry,
  unit: number,
  dimensions: { width: number, height: number, sheet?: IconSize },
): Record<string, string> {
  return {
    backgroundImage: 'none',
    imageRendering: entry.pixelated === true ? 'pixelated' : 'auto',
    '--oc-project-icon-renderer': rendererOf(entry),
    '--oc-project-icon-source-width': `${dimensions.width / unit}em`,
    '--oc-project-icon-source-height': `${dimensions.height / unit}em`,
    '--oc-project-icon-image-rendering': entry.pixelated === true ? 'pixelated' : 'auto',
    ...createProjectIconPaint(entry, dimensions.sheet),
  }
}

function toCssPropertyName(property: string): string {
  return property.startsWith('--')
    ? property
    : property.replace(/[A-Z]/g, character => `-${character.toLowerCase()}`)
}

export function createProjectIconStyle(
  entry: ProjectIconCatalogEntry,
  readDimensions?: ProjectIconDimensionReader,
): Record<string, string> {
  const dimensions = displayDimensions(entry, readDimensions)
  const unit = dimensions.height
  return {
    width: `${dimensions.width / unit}em`,
    height: '1em',
    ...createProjectIconRenderStyle(entry, unit, dimensions),
  }
}

export function createProjectIconPreviewStyle(
  entry: ProjectIconCatalogEntry,
  readDimensions?: ProjectIconDimensionReader,
): Record<string, string> {
  const dimensions = displayDimensions(entry, readDimensions)
  const unit = Math.max(dimensions.width, dimensions.height)
  return {
    width: `${dimensions.width / unit}em`,
    height: `${dimensions.height / unit}em`,
    ...createProjectIconRenderStyle(entry, unit, dimensions),
  }
}

export function createProjectIconCssProperties(
  entry: ProjectIconCatalogEntry,
  readDimensions?: ProjectIconDimensionReader,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(createProjectIconStyle(entry, readDimensions))
      .map(([property, value]) => [toCssPropertyName(property), value]),
  )
}

type Dictionary = Readonly<Record<string, string>> | null | undefined
const usesDictionary = (names: readonly { name: string }[]) => names.some(item => item.name.includes('{{'))
const localizeName = <T extends { name: string }>(item: T, dictionary: Dictionary): T =>
  ({ ...item, name: resolveDictionaryText(item.name, dictionary ?? null).text })

/**
 * 图标集和图标的名称可以引用字典。给卡牌编辑、富文本等使用方的目录按当前语言翻译名称；
 * 图标注册表编辑器读的是原始文件，仍显示原始值。条目复制时保留懒加载的 `src`（尺寸缓存按 `src` 索引）。
 */
export function localizeProjectIconCatalog(catalog: ProjectIconCatalog, dictionary: Dictionary): ProjectIconCatalog {
  if (!usesDictionary(catalog.series) && !usesDictionary(catalog.entries)) return catalog
  const series = catalog.series.map(item => localizeName(item, dictionary))
  const entries = catalog.entries.map(entry => Object.defineProperties({}, {
    ...Object.getOwnPropertyDescriptors(entry),
    name: { value: resolveDictionaryText(entry.name, dictionary ?? null).text, enumerable: true },
  }) as ProjectIconCatalogEntry)
  return {
    series,
    entries,
    seriesByKey: new Map(series.map(item => [item.key.toLowerCase(), item])),
    entriesByIdentity: new Map(entries.map(entry => [projectIconIdentity(entry.seriesKey, entry.iconKey), entry])),
  }
}

/** 属性面板的图标选择直接读注册表里的图标集，同样按当前语言翻译名称。 */
export function localizeProjectIconSeries(series: readonly ProjectIconSeries[], dictionary: Dictionary): readonly ProjectIconSeries[] {
  if (!usesDictionary(series) && !series.some(item => usesDictionary(item.icons))) return series
  return series.map(item => ({ ...localizeName(item, dictionary), icons: item.icons.map(icon => localizeName(icon, dictionary)) }))
}
