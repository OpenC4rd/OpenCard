/** 为一个资源范围（项目或包）组装图标目录；图标多时放到后台分批准备，避免卡住界面。 */
import { markRaw } from 'vue'
import { convertFileSrc } from '@tauri-apps/api/core'
import { taskScheduler } from '../../../utils/taskScheduler'
import type { ProjectIconRegistryDocument } from '../model/projectIconRegistry'
import { resolveResourcePath } from '../model/scopedResourcePath'
import { prepareProjectIconEntries } from './projectIndexWorker'
import {
  buildProjectIconCatalog,
  EMPTY_PROJECT_ICON_CATALOG,
  type ProjectIconCatalog,
  type ProjectIconCatalogEntry,
  type ProjectIconDimensionReader,
  type ProjectIconSeriesRuntime,
} from './projectIconCatalog'

export async function buildScopeIconCatalog(
  root: string,
  projectRoot: string,
  icons: ProjectIconRegistryDocument,
  assetSrc: (path: string) => string = convertFileSrc,
  readDimensions?: ProjectIconDimensionReader,
): Promise<ProjectIconCatalog> {
  const series = icons.iconSeries ?? []
  if (series.length === 0) return EMPTY_PROJECT_ICON_CATALOG
  const resolve = (source: string) => {
    const resolved = resolveResourcePath({ scopeRootPath: root, projectRootPath: projectRoot, reference: source })
    return resolved.ok ? assetSrc(resolved.value) : ''
  }
  if (series.reduce((count, item) => count + item.icons.length, 0) <= 256) {
    return markRaw(buildProjectIconCatalog(series, resolve, readDimensions))
  }
  function* rows() {
    for (const item of series) for (const icon of item.icons) yield { ...icon, seriesKey: item.key }
  }
  const prepared = await prepareProjectIconEntries(rows())
  const entries: ProjectIconCatalogEntry[] = []
  const runtimeSeries: ProjectIconSeriesRuntime[] = []
  const seriesByKey = new Map<string, ProjectIconSeriesRuntime>()
  const entriesByIdentity = new Map<string, ProjectIconCatalogEntry>()
  await taskScheduler.forEach(series, item => {
    const value = { name: item.name, key: item.key }
    runtimeSeries.push(value); seriesByKey.set(item.key.toLowerCase(), value)
  })
  await taskScheduler.forEach(prepared, row => {
    const { identity, ...icon } = row
    const entry: ProjectIconCatalogEntry = {
      ...icon,
      get src() { return resolve(icon.source) },
      ...(readDimensions ? { readDimensions } : {}),
    }
    entries.push(entry); entriesByIdentity.set(identity!, entry)
  })
  return markRaw({ series: runtimeSeries, entries, seriesByKey, entriesByIdentity })
}
