import {
  normalizePackageDescription,
  normalizePackageLicense,
  type ResourcePackagePublicFont,
  type ResourcePackagePublicIconSeries,
} from '../model/resourcePackage'
import {
  parseProjectFontRegistryText,
  serializeProjectFontRegistry,
  type ProjectFont,
} from '../model/projectFontRegistry'
import {
  PROJECT_FONT_REGISTRY_FILE_NAME,
  PROJECT_ICON_SET_FILE_NAME,
  PROJECT_PROFILE_FILE_NAME,
  projectIconSetDirectory,
} from '../model/projectStructure'
import { readProjectIconRegistry } from './projectIconUnits'
import { isProjectCoverPath, resolveCoverAbsolutePath } from '../model/projectCover'
import { parseProjectMetadataText } from '../model/projectMetadata'
import type { FileSystemService } from './fileSystemService'
import { invoke } from '@tauri-apps/api/core'
import { resolveFileType } from '../model/fileTypes'
import { resolveResourcePath, type PackageScopeRoots } from '../model/scopedResourcePath'
import { serializeProjectIconSetManifest, type ProjectIcon } from '../model/projectIcons'

type ResourcePackageProjectBuildOptions = {
  fs: Pick<FileSystemService, 'readFile' | 'fileExists' | 'readDirectory'>
  projectRootPath: string
  /** 身份由打包界面填:包自己说清楚自己是谁,文件名不算数。 */
  author: string
  name: string
  version: string
  title: string
  description?: string
  license?: string
  /** 项目的包解开在哪 —— 内化时要从那里取文件。 */
  packageRoots?: PackageScopeRoots
  imageSelection?: { paths: readonly string[] }
  fontSelection?: { familyKeys: readonly string[], compositionKeys: readonly string[] }
  iconSelection?: { seriesKeys: readonly string[] }
  otherSelection?: { paths: readonly string[] }
  outputPath: string
}

/**
 * 包内一个文件的来源：打包在 Rust 侧完成，前端只给这份清单，内容不再读进 webview。
 * `stored` 表示已是压缩格式（png/jpeg/webp/avif/woff2），写包时直接存，省一次无用的 deflate。
 */
type ResourcePackagePlannedFile = {
  sourcePath: string
  archivePath: string
  stored: boolean
}

const ALREADY_COMPRESSED_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'avif', 'woff2'])

function plannedFile(sourcePath: string, archivePath: string): ResourcePackagePlannedFile {
  const name = archivePath.split('/').pop() ?? archivePath
  const dot = name.lastIndexOf('.')
  const extension = dot > 0 ? name.slice(dot + 1).toLocaleLowerCase() : ''
  return { sourcePath, archivePath, stored: ALREADY_COMPRESSED_EXTENSIONS.has(extension) }
}

type ResourcePackageProjectBuildResult = {
  outputPath: string
  fingerprint: string
}

export type ResourcePackageBuildRequest = {
  outputPath: string
  author: string
  name: string
  version: string
  title: string
  description: string
  license: string
  cover?: string
  files: readonly ResourcePackagePlannedFile[]
  texts: readonly { archivePath: string, text: string }[]
  publicFonts: readonly ResourcePackagePublicFont[]
  publicIconSeries: readonly ResourcePackagePublicIconSeries[]
}

/**
 * 包自动沿用项目封面；没有封面、封面缺失或不是图片时返回 null，绝不中断打包。
 */
async function buildCoverProjection(
  options: ResourcePackageProjectBuildOptions,
  root: string,
): Promise<string | null> {
  try {
    const profilePath = `${root}/${PROJECT_PROFILE_FILE_NAME}`
    if (!await options.fs.fileExists(profilePath)) return null
    const profile = parseProjectMetadataText(await options.fs.readFile(profilePath))
    const relativePath = profile?.cover
    if (!relativePath || !isProjectCoverPath(relativePath)) return null
    if (!await options.fs.fileExists(resolveCoverAbsolutePath(root, relativePath))) return null
    return relativePath
  } catch {
    return null
  }
}

/** 绝对路径 → 项目相对路径（正斜杠）；不在项目内时返回空串。 */
function projectRelativePath(root: string, value: string): string {
  const path = value.trim().replace(/\\/g, '/')
  const rootIdentity = root.replace(/\\/g, '/').replace(/\/+$/, '').toLocaleLowerCase()
  const pathIdentity = path.toLocaleLowerCase()
  if (pathIdentity === rootIdentity) return ''
  return pathIdentity.startsWith(`${rootIdentity}/`) ? path.slice(rootIdentity.length + 1) : ''
}

const INTERNAL_DIRECTORIES = new Set(['.git', '.opencard'])

function resolveSelectedImage(root: string, value: string): string {
  const path = value.trim().replace(/\\/g, '/')
  const absolute = path.startsWith('/') || /^[a-z]:\//i.test(path)
  const relativePath = absolute ? projectRelativePath(root, path) : path
  const segments = relativePath.split('/')
  if (/^[a-z]:/i.test(relativePath)
    || segments.some(segment => !segment || segment === '.' || segment === '..'
    || /[\u0000-\u001f\u007f]/.test(segment))) {
    throw new Error(`Selected image path is outside the project or unsafe: ${value}`)
  }
  if (INTERNAL_DIRECTORIES.has(segments[0]!.toLocaleLowerCase())) {
    throw new Error(`Selected image path is managed or internal: ${value}`)
  }
  if (resolveFileType(relativePath, root).id !== 'image') {
    throw new Error(`Selected project file is not an image: ${value}`)
  }
  return relativePath
}

function resolveSelectedFile(value: string): string {
  const relativePath = value.trim().replace(/\\/g, '/')
  const segments = relativePath.split('/')
  if (INTERNAL_DIRECTORIES.has(segments[0]!.toLocaleLowerCase())
    || segments.some(segment => !segment || segment === '.' || segment === '..')) {
    throw new Error(`Selected project file is internal or unsafe: ${value}`)
  }
  return relativePath
}

/** 不分大小写去重，留先出现的。 */
function uniquePaths(paths: readonly string[]): string[] {
  const seen = new Set<string>()
  return paths.filter(path => seen.size < seen.add(path.toLocaleLowerCase()).size)
}

function selectedIdentities(keys: readonly string[]): Set<string> {
  return new Set(keys.map(key => key.toLocaleLowerCase()))
}

/**
 * 一条引用在包内的落点：限定符（如果有）之后的路径。
 *
 * 项目文件 `.opencard/fonts/x.woff2` 落成 `.opencard/fonts/x.woff2`；
 * 来自别人的包 `alice/support@1.2.0#fonts/shared.ttf` 落成 `fonts/shared.ttf`。
 * 两者落到包内之后都只是当前作用域里的相对路径 —— 这就是"内化"：
 * 复制的是资源文件本身，包里不留任何对别的包的引用。
 */
function archivedReferencePath(source: string): string {
  const hash = source.indexOf('#')
  return (hash < 0 ? source : source.slice(hash + 1)).trim()
}

/** 把一条资源引用（可能指向项目，也可能指向某个已解开的包）的文件收进清单，返回它在包内的路径。 */
async function bundleResource(
  options: ResourcePackageProjectBuildOptions,
  root: string,
  files: Map<string, ResourcePackagePlannedFile>,
  reference: string,
  label: string,
): Promise<string> {
  const resolved = resolveResourcePath({
    scopeRootPath: root, projectRootPath: root, reference, packageRoots: options.packageRoots,
  })
  if (!resolved.ok) throw new Error(`${label} file path is invalid: ${reference}`)
  if (!await options.fs.fileExists(resolved.value)) throw new Error(`${label} file is missing: ${reference}`)
  const entryPath = archivedReferencePath(reference)
  const identity = entryPath.toLocaleLowerCase()
  if (!files.has(identity)) files.set(identity, plannedFile(resolved.value, entryPath))
  return entryPath
}

async function buildFontProjection(
  options: ResourcePackageProjectBuildOptions,
  root: string,
) {
  const publicFamilyKeys = selectedIdentities(options.fontSelection?.familyKeys ?? [])
  const selectedCompositionKeys = selectedIdentities(options.fontSelection?.compositionKeys ?? [])
  if (publicFamilyKeys.size === 0 && selectedCompositionKeys.size === 0) {
    return null
  }

  const registryPath = `${root}/${PROJECT_FONT_REGISTRY_FILE_NAME}`
  if (!await options.fs.fileExists(registryPath)) throw new Error('Project font registry is missing')
  const document = parseProjectFontRegistryText(await options.fs.readFile(registryPath))
  if (!document) throw new Error('Project font registry is invalid')
  const families = document.families ?? []
  const compositions = document.compositions ?? []
  const familiesByKey = new Map(families.map(family => [family.key.toLocaleLowerCase(), family]))
  const compositionsByKey = new Map(compositions.map(composition => [composition.key.toLocaleLowerCase(), composition]))

  for (const key of publicFamilyKeys) {
    if (!familiesByKey.has(key)) throw new Error(`Selected project font is unavailable: ${key}`)
  }
  const includedFamilyKeys = new Set(publicFamilyKeys)
  for (const key of selectedCompositionKeys) {
    const composition = compositionsByKey.get(key)
    if (!composition) throw new Error(`Selected font composition is unavailable: ${key}`)
    for (const member of composition.members) {
      const memberKey = member.fontKey.toLocaleLowerCase()
      if (!familiesByKey.has(memberKey)) {
        throw new Error(`Font composition ${composition.key} references unavailable project font: ${member.fontKey}`)
      }
      includedFamilyKeys.add(memberKey)
    }
  }

  const selectedFamilies = families.filter(family => includedFamilyKeys.has(family.key.toLocaleLowerCase()))
  const publicFamilies = selectedFamilies.filter(family => publicFamilyKeys.has(family.key.toLocaleLowerCase()))
  const selectedCompositions = compositions.filter(composition => selectedCompositionKeys.has(composition.key.toLocaleLowerCase()))
  const files = new Map<string, ResourcePackagePlannedFile>()
  const projectedFamilies: ProjectFont[] = []
  for (const family of selectedFamilies) {
    const projectedFiles: ProjectFont['files'] = {}
    for (const [weight, styles] of Object.entries(family.files)) {
      if (!styles) continue
      const projectedStyles: { upright?: string, italic?: string } = {}
      for (const style of ['upright', 'italic'] as const) {
        const source = styles[style]
        if (source) projectedStyles[style] = await bundleResource(options, root, files, source, 'Project font')
      }
      projectedFiles[weight as keyof ProjectFont['files']] = projectedStyles
    }
    projectedFamilies.push({ ...family, files: projectedFiles })
  }
  return {
    document: {
      ...(projectedFamilies.length ? { families: projectedFamilies } : {}),
      ...(selectedCompositions.length ? { compositions: selectedCompositions } : {}),
    },
    files: [...files.values()],
    publicFonts: [
      ...publicFamilies.map(family => ({ key: family.key, title: family.name })),
      ...selectedCompositions.map(composition => ({ key: composition.key, title: composition.name })),
    ],
  }
}

async function buildIconProjection(
  options: ResourcePackageProjectBuildOptions,
  root: string,
) {
  const selectedSeriesKeys = selectedIdentities(options.iconSelection?.seriesKeys ?? [])
  if (selectedSeriesKeys.size === 0) return null

  const { document, errors } = await readProjectIconRegistry(options.fs, root)
  if (errors.length > 0) throw new Error(`Project icon registry is invalid: ${errors.join('; ')}`)
  const series = document.iconSeries ?? []
  const seriesByKey = new Map(series.map(entry => [entry.key.toLocaleLowerCase(), entry]))
  for (const key of selectedSeriesKeys) {
    if (!seriesByKey.has(key)) throw new Error(`Selected project icon series is unavailable: ${key}`)
  }

  const selectedSeries = series.filter(entry => selectedSeriesKeys.has(entry.key.toLocaleLowerCase()))
  const files = new Map<string, ResourcePackagePlannedFile>()
  const projectedSeries: typeof selectedSeries = []
  for (const entry of selectedSeries) {
    const icons: ProjectIcon[] = []
    for (const icon of entry.icons) {
      icons.push({ ...icon, source: await bundleResource(options, root, files, icon.source, 'Project icon') })
    }
    projectedSeries.push({ ...entry, icons })
  }
  return {
    series: projectedSeries,
    files: [...files.values()],
    publicIconSeries: selectedSeries.map(({ key, name, icons }) => ({ key, title: name, count: icons.length })),
  }
}

export async function buildResourcePackageFromProject(
  options: ResourcePackageProjectBuildOptions,
): Promise<ResourcePackageProjectBuildResult> {
  const root = options.projectRootPath.replace(/\\/g, '/').replace(/[\\/]+$/, '')
  if (!root) throw new Error('Project root path is required')
  const images = uniquePaths((options.imageSelection?.paths ?? []).map(path => resolveSelectedImage(root, path)))
  const otherFiles = uniquePaths((options.otherSelection?.paths ?? []).map(resolveSelectedFile))
  const fonts = await buildFontProjection(options, root)
  const icons = await buildIconProjection(options, root)
  if (images.length === 0 && otherFiles.length === 0 && !fonts && !icons) {
    throw new Error('Select at least one resource')
  }
  const files: ResourcePackagePlannedFile[] = [...fonts?.files ?? [], ...icons?.files ?? []]
  for (const [label, paths] of [['image', images], ['file', otherFiles]] as const) {
    for (const path of paths) {
      if (!await options.fs.fileExists(`${root}/${path}`)) throw new Error(`Selected project ${label} is missing: ${path}`)
      files.push(plannedFile(`${root}/${path}`, path))
    }
  }
  const cover = await buildCoverProjection(options, root)
  if (cover && !files.some(file => file.archivePath.toLocaleLowerCase() === cover.toLocaleLowerCase())) {
    files.push(plannedFile(resolveCoverAbsolutePath(root, cover), cover))
  }
  const texts: { archivePath: string, text: string }[] = []
  if (fonts) texts.push({ archivePath: PROJECT_FONT_REGISTRY_FILE_NAME, text: serializeProjectFontRegistry(fonts.document) })
  // 包里的图标和项目里同一个布局：每套一个文件夹，清单与图标文件同夹。
  for (const series of icons?.series ?? []) {
    texts.push({
      archivePath: `${projectIconSetDirectory(series.key)}/${PROJECT_ICON_SET_FILE_NAME}`,
      text: serializeProjectIconSetManifest(series),
    })
  }
  const localePath = `${root}/.opencard/locale.json`
  if (await options.fs.fileExists(localePath)) {
    texts.push({ archivePath: '.opencard/locale.json', text: await options.fs.readFile(localePath) })
  }
  const { outputPath, author, name, version, title } = options
  // 包里没有依赖清单：用到的别人的资源已经内化成包内的普通文件。
  const request: ResourcePackageBuildRequest = {
    outputPath, author, name, version, title,
    description: normalizePackageDescription(options.description),
    license: normalizePackageLicense(options.license),
    ...(cover ? { cover } : {}),
    files,
    texts,
    publicFonts: fonts?.publicFonts ?? [],
    publicIconSeries: icons?.publicIconSeries ?? [],
  }
  return await invoke<ResourcePackageProjectBuildResult>('build_resource_package', { request })
}
