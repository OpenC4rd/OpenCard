import type {
  PropertyFieldCapabilities,
  PropertyFontScope,
  PropertyIconScope,
} from '../../../shared/ui/property-editor/propertyEditor.types'
import { formatPackageCoordinate, parsePackageQualifier } from '../model/packageCoordinate'
import type { FileSystemService } from './fileSystemService'
import {
  createProjectIconPreviewStyle,
  createProjectIconStyle,
  EMPTY_PROJECT_ICON_CATALOG,
  type ProjectIconCatalog,
  type ProjectIconDimensionReader,
} from './projectIconCatalog'
import { readProjectIconSize } from './projectIconDimensionResolver'
import {
  resolveProjectEnvironmentFontFamily,
  resolveProjectResourcePackage,
  type ProjectResourceEnvironment,
} from './projectResourceEnvironment'
import {
  PROJECT_FONT_REGISTRY_FILE_NAME,
  PROJECT_ICON_REGISTRY_PATH,
} from '../model/projectStructure'
import { createResourceFilePathScopes } from './resourceDirectoryProvider'

type CreateResourcePropertyCapabilitiesOptions = {
  projectLabel: string
  rootPath?: string | null
  fs?: Pick<FileSystemService, 'readDirectoryEntries' | 'fileExists'>
  resourceEnvironment?: ProjectResourceEnvironment | null
  projectIconCatalog?: ProjectIconCatalog | null
  readIconDimensions?: ProjectIconDimensionReader
  /** 打开项目文件（绝对路径）；缺省则选择器不显示「管理…」。 */
  openFile?: (path: string) => unknown
}

function buildIconScope(
  packageKey: string | null,
  label: string,
  catalog: ProjectIconCatalog,
  readDimensions: ProjectIconDimensionReader,
): PropertyIconScope {
  const prefix = packageKey ? `${packageKey}#` : ''
  const entriesBySeries = new Map<string, ProjectIconCatalog['entries'][number][]>()
  for (const entry of catalog.entries) {
    const seriesKey = entry.seriesKey.toLocaleLowerCase()
    let list = entriesBySeries.get(seriesKey)
    if (!list) {
      list = []
      entriesBySeries.set(seriesKey, list)
    }
    list.push(entry)
  }

  return {
    key: packageKey ?? 'project',
    packageKey,
    label,
    series: catalog.series.map(series => ({
      key: series.key,
      name: series.name,
      entries: (entriesBySeries.get(series.key.toLocaleLowerCase()) ?? []).map(entry => ({
        key: `${entry.seriesKey}/${entry.iconKey}`,
        value: `${prefix}icon:${entry.seriesKey}/${entry.iconKey}`,
        iconPath: `${prefix}${entry.seriesKey}/${entry.iconKey}`,
        seriesKey: entry.seriesKey,
        iconKey: entry.iconKey,
        name: entry.name,
        get inlineStyle() {
          return createProjectIconStyle(entry, readDimensions)
        },
        get previewStyle() {
          return createProjectIconPreviewStyle(entry, readDimensions)
        },
      })),
    })),
  }
}

function buildFontScope(
  packageKey: string | null,
  label: string,
  environment: ProjectResourceEnvironment,
): PropertyFontScope {
  const prefix = packageKey ? `${packageKey}#` : ''
  return {
    key: packageKey ?? 'project',
    label,
    packageKey,
    entries: Object.entries(environment.fonts).map(([key, entry]) => ({
      key: `${prefix}${key}`,
      value: `${prefix}font:${key}`,
      label: entry.name,
      detail: `${prefix}font:${key}`,
      cssFamily: resolveProjectEnvironmentFontFamily(`font:${key}`, environment),
    })),
  }
}

/** 已经解开的包，连同它的坐标和显示名。 */
function listPackages(env: ProjectResourceEnvironment | null | undefined) {
  return [...env?.packageEnvironments ?? []].flatMap(([key, environment]) => {
    const qualifier = parsePackageQualifier(key)
    const pkg = env && qualifier ? resolveProjectResourcePackage(env, qualifier) : null
    if (!pkg) return []
    const coordinate = formatPackageCoordinate(pkg.coordinate)
    return [{ coordinate, label: pkg.manifest.title || coordinate, environment }]
  })
}

export function createResourcePropertyCapabilities(
  options: CreateResourcePropertyCapabilitiesOptions,
): PropertyFieldCapabilities {
  const { openFile, rootPath, projectLabel, resourceEnvironment: env } = options
  const files = rootPath && options.fs
    ? createResourceFilePathScopes(rootPath, env, options.fs, { hideDotFiles: true, projectLabel })
    : undefined
  const packages = listPackages(env)
  const readDimensions = options.readIconDimensions ?? readProjectIconSize
  const fonts = env && [
    buildFontScope(null, projectLabel, env),
    ...packages.map(({ coordinate, label, environment }) => buildFontScope(coordinate, label, environment)),
  ]
  const projectIcons = options.projectIconCatalog ?? env?.iconCatalog ?? EMPTY_PROJECT_ICON_CATALOG
  const icons = [
    buildIconScope(null, projectLabel, projectIcons, readDimensions),
    ...packages.filter(({ environment }) => environment.iconCatalog.entries.length)
      .map(({ coordinate, label, environment }) => buildIconScope(coordinate, label, environment.iconCatalog, readDimensions)),
  ]
  const asset = env?.asset
  const resolveImagePreview = asset && ((reference: string) => {
    const result = asset(reference)
    return result.status === 'ready' ? result.src ?? null : null
  })

  const openRegistry = (name: string) => () => { void openFile?.(`${rootPath?.replace(/[\\/]+$/, '')}/${name}`) }
  const manage = {
    fonts: openRegistry(PROJECT_FONT_REGISTRY_FILE_NAME),
    icons: openRegistry(PROJECT_ICON_REGISTRY_PATH),
  }

  return {
    ...(openFile && rootPath ? { manage } : {}),
    ...(files ? { files } : {}),
    ...(fonts ? { fonts } : {}),
    icons,
    ...(resolveImagePreview ? { resolveImagePreview } : {}),
  }
}
