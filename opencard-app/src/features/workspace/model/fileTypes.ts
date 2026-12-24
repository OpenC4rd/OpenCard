export { RESOURCE_PACKAGE_EXTENSION, RESOURCE_PACKAGE_SUFFIX } from './resourcePackage'
/**
 * 模块说明：
 * - 定义文件类型语义与文件树图标解析规则
 * 职责边界：
 * - 只返回文件语义结果 不处理编辑器渲染流程
 */
import type { IconToken, IconTone } from '../../../shared/ui/icon/iconRegistry'
import { OBJECT_FOLDER_SUFFIX } from '../../../entities/ocstate/ocobject'
import { globMatches } from '../../../shared/model/filePath'
import {
  PROJECT_ICON_DIRECTORY,
  PROJECT_CUSTOM_BLOCK_REGISTRY_FILE_NAME,
  PROJECT_ICON_REGISTRY_PATH,
  PROJECT_INTERNAL_DIRECTORY_NAME,
  PROJECT_PACKAGE_DIRECTORY,
} from './projectStructure'

const CARD_DOCUMENT_EXTENSION = 'ocdocument'
export const CARD_DOCUMENT_SUFFIX = `.${CARD_DOCUMENT_EXTENSION}`

interface FileTypeDefinition {
  id: string
  labelKey: string
  extensions?: string[]
  patterns?: string[]
  fileNames?: string[]
  icon: IconToken
  iconTone?: IconTone
  language?: string
  editorId: string
  previewable?: boolean
  /** 打开的地址是一个文件夹，不是文件：没有单个文件的版本历史。 */
  folder?: true
  /**
   * 版本对比的取数方式；缺省按文本对比，只读两侧内容。
   * `resource`：二进制资源，不读内容，由编辑器从两侧的版本快照里取文件。
   * `document`：既读内容，也要版本快照来解析它引用的资源。
   */
  diff?: 'resource' | 'document'
}

export interface EntryIconPresentation {
  icon: IconToken
  tone?: EntryIconTone
}

type EntryIconTone = IconTone

const iconTone = {
  opencard: 'file-opencard',
  json: 'file-json',
  markdown: 'file-markdown',
  typescript: 'file-typescript',
  javascript: 'file-javascript',
  vue: 'file-vue',
  html: 'file-html',
  css: 'file-css',
  image: 'file-image',
  config: 'file-config',
} as const satisfies Record<string, EntryIconTone>

const defaultFileType: FileTypeDefinition = {
  id: 'unsupported',
  labelKey: 'fileTypes.unsupported',
  icon: 'mdiFileOutline',
  iconTone: 'muted',
  editorId: 'unsupported-file',
}

const fileTypes: FileTypeDefinition[] = [
  {
    id: 'plaintext',
    labelKey: 'fileTypes.plaintext',
    extensions: ['txt'],
    icon: 'mdiCardTextOutline',
    iconTone: 'muted',
    language: 'plaintext',
    editorId: 'monaco',
  },
  {
    id: 'opencard-project-profile',
    labelKey: 'fileTypes.opencardProjectProfile',
    patterns: ['.opencard/project.json'],
    icon: 'mdiFileCogOutline',
    iconTone: iconTone.config,
    language: 'json',
    editorId: 'project-config',
    previewable: true,
  },
  {
    id: 'gitignore',
    labelKey: 'fileTypes.gitignore',
    fileNames: ['.gitignore'],
    icon: 'mdiEyeOffOutline',
    iconTone: iconTone.config,
    language: 'plaintext',
    editorId: 'gitignore',
  },
  {
    id: 'opencard-font-registry',
    labelKey: 'fileTypes.opencardFontRegistry',
    patterns: ['.opencard/fonts/fonts.json'],
    icon: 'mdiFormatFont',
    iconTone: iconTone.config,
    language: 'json',
    editorId: 'font-registry',
    previewable: true,
  },
  {
    id: 'opencard-icon-registry',
    labelKey: 'fileTypes.opencardIconRegistry',
    patterns: [PROJECT_ICON_REGISTRY_PATH],
    folder: true,
    icon: 'mdiStickerEmoji',
    iconTone: iconTone.config,
    language: 'json',
    editorId: 'icon-registry',
    previewable: true,
  },
  {
    id: 'opencard-custom-block-registry',
    labelKey: 'fileTypes.opencardCustomBlockRegistry',
    patterns: [PROJECT_CUSTOM_BLOCK_REGISTRY_FILE_NAME],
    icon: 'mdiToyBrickOutline',
    iconTone: iconTone.config,
    language: 'json',
    editorId: 'custom-block-registry',
    previewable: true,
  },
  {
    id: 'opencard-dictionary',
    labelKey: 'fileTypes.opencardDictionary',
    patterns: ['.opencard/locale.json'],
    icon: 'mdiTranslate',
    iconTone: iconTone.config,
    language: 'json',
    editorId: 'dictionary',
    previewable: true,
  },
  {
    id: 'opencard-resource-package',
    labelKey: 'fileTypes.opencardResourcePackage',
    extensions: ['ocpack'],
    icon: 'mdiPackageVariantClosed',
    iconTone: iconTone.opencard,
    editorId: 'package-manifest',
    previewable: true,
  },
  {
    /**
     * 包文件夹自己也是一个"页面"：项目里装了哪些包，就是那个文件夹里有哪几个归档。
     * 它不是磁盘上的文件，所以列表里只由点这一行打开（见侧栏的包目录行）。
     */
    id: 'opencard-package-directory',
    labelKey: 'fileTypes.opencardResourcePackage',
    patterns: [`${PROJECT_INTERNAL_DIRECTORY_NAME}/${PROJECT_PACKAGE_DIRECTORY}`],
    folder: true,
    icon: 'mdiPackageVariantClosed',
    iconTone: iconTone.config,
    editorId: 'package-manager',
    previewable: true,
  },
  {
    id: 'opencard',
    labelKey: 'fileTypes.opencard',
    extensions: [CARD_DOCUMENT_EXTENSION],
    icon: 'mdiCardsOutline',
    iconTone: iconTone.opencard,
    language: 'json',
    editorId: 'card-designer',
    previewable: true,
    diff: 'document',
  },
  {
    id: 'ocstate',
    labelKey: 'fileTypes.ocstate',
    extensions: ['ocstate'],
    icon: 'mdiViewDashboard',
    iconTone: iconTone.opencard,
    language: 'json',
    editorId: 'ocstate-editor',
  },
  {
    id: 'opencard-custom-block',
    labelKey: 'fileTypes.opencardCustomBlock',
    extensions: ['ocblock'],
    icon: 'mdiToyBrickOutline',
    iconTone: 'block-simple-container',
    editorId: 'unsupported-file',
  },
  {
    id: 'json',
    labelKey: 'fileTypes.json',
    extensions: ['json'],
    patterns: ['**/package.json'],
    fileNames: ['package-lock.json', 'tsconfig.json', 'jsconfig.json'],
    icon: 'mdiCodeJson',
    iconTone: iconTone.json,
    language: 'json',
    editorId: 'monaco',
    previewable: true,
  },
  {
    id: 'markdown',
    labelKey: 'fileTypes.markdown',
    extensions: ['md'],
    fileNames: ['readme.md'],
    icon: 'mdiLanguageMarkdownOutline',
    iconTone: iconTone.markdown,
    language: 'markdown',
    editorId: 'monaco',
  },
  {
    id: 'typescript',
    labelKey: 'fileTypes.typescript',
    extensions: ['ts', 'tsx'],
    fileNames: ['vite.config.ts'],
    icon: 'mdiLanguageTypescript',
    iconTone: iconTone.typescript,
    language: 'typescript',
    editorId: 'monaco',
  },
  {
    id: 'javascript',
    labelKey: 'fileTypes.javascript',
    extensions: ['js', 'jsx', 'mjs', 'cjs'],
    icon: 'mdiLanguageJavascript',
    iconTone: iconTone.javascript,
    language: 'javascript',
    editorId: 'monaco',
  },
  {
    id: 'vue',
    labelKey: 'fileTypes.vue',
    extensions: ['vue'],
    icon: 'mdiVuejs',
    iconTone: iconTone.vue,
    language: 'vue',
    editorId: 'monaco',
  },
  {
    id: 'html',
    labelKey: 'fileTypes.html',
    extensions: ['html'],
    icon: 'mdiLanguageHtml5',
    iconTone: iconTone.html,
    language: 'html',
    editorId: 'monaco',
  },
  {
    id: 'css',
    labelKey: 'fileTypes.css',
    extensions: ['css', 'scss', 'sass', 'less'],
    icon: 'mdiLanguageCss3',
    iconTone: iconTone.css,
    language: 'css',
    editorId: 'monaco',
  },
  {
    id: 'font',
    labelKey: 'fileTypes.font',
    extensions: ['woff', 'woff2', 'ttf', 'otf', 'ttc', 'otc'],
    icon: 'mdiFormatFont',
    iconTone: 'active',
    editorId: 'font-preview',
    diff: 'resource',
  },
  {
    id: 'image',
    labelKey: 'fileTypes.image',
    extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'],
    icon: 'mdiFileImageOutline',
    iconTone: iconTone.image,
    editorId: 'image-preview',
    diff: 'resource',
  },
  {
    id: 'pdf',
    labelKey: 'fileTypes.pdf',
    extensions: ['pdf'],
    icon: 'mdiFilePdfBox',
    iconTone: 'danger',
    editorId: 'pdf-preview',
  },
  {
    id: 'env',
    labelKey: 'fileTypes.env',
    fileNames: ['.env', '.env.local', '.env.development', '.env.production'],
    icon: 'mdiFileKeyOutline',
    iconTone: 'warning',
    language: 'plaintext',
    editorId: 'monaco',
  },
  {
    id: 'gitignore',
    labelKey: 'fileTypes.git',
    fileNames: ['.gitignore', '.gitattributes'],
    icon: 'mdiSourceBranch',
    iconTone: 'danger',
    language: 'plaintext',
    editorId: 'monaco',
  },
]

function normalizeSegment(value: string): string {
  return value.trim().toLowerCase()
}

function isWindowsLikePath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/')
  return /^[A-Za-z]:\//.test(normalized) || normalized.startsWith('//')
}

function getBaseName(path: string): string {
  const normalized = path.replace(/\\/g, '/')
  const segments = normalized.split('/')
  return segments[segments.length - 1] ?? normalized
}

function getExtension(path: string): string {
  const baseName = getBaseName(path)
  const dotIndex = baseName.lastIndexOf('.')
  if (dotIndex <= 0 || dotIndex === baseName.length - 1) {
    return ''
  }

  return normalizeSegment(baseName.slice(dotIndex + 1))
}

function isRegisteredManagedSource(
  path: string,
  projectRoot: string | undefined,
  registeredSources: ReadonlySet<string> | undefined,
): boolean {
  if (!projectRoot || !registeredSources) return false

  const normalizedPath = path.replace(/\\/g, '/')
  const normalizedRoot = projectRoot.replace(/\\/g, '/').replace(/\/+$/, '')
  const prefix = `${normalizedRoot}/`
  const relativePath = isWindowsLikePath(projectRoot)
    ? normalizedPath.toLocaleLowerCase().startsWith(prefix.toLocaleLowerCase())
      ? normalizedPath.slice(prefix.length)
      : null
    : normalizedPath.startsWith(prefix)
      ? normalizedPath.slice(prefix.length)
      : null
  if (!relativePath) return false

  return [...registeredSources].some((source) => {
    const normalizedSource = source.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
    return isWindowsLikePath(projectRoot)
      ? normalizedSource.toLocaleLowerCase() === relativePath.toLocaleLowerCase()
      : normalizedSource === relativePath
  })
}

export function resolveFileType(path: string, projectRoot?: string): FileTypeDefinition {
  const baseName = normalizeSegment(getBaseName(path))
  const normalizedPath = path.replace(/\\/g, '/').replace(/^.*?(?=\.opencard\/)/i, '').replace(/^\/+/, '')
  const caseInsensitive = isWindowsLikePath(projectRoot ?? path)

  const patternMatch = fileTypes.find((definition) => definition.patterns?.some((pattern) => (
    globMatches(normalizedPath, pattern, caseInsensitive)
  )))
  if (patternMatch) return patternMatch

  const fileNameMatch = fileTypes.find((definition) => Boolean(definition.fileNames?.some((fileName) => (
    caseInsensitive ? normalizeSegment(fileName) === baseName : fileName === getBaseName(path)
  ))))
  if (fileNameMatch) return fileNameMatch

  const extension = getExtension(path)
  const extensionMatch = fileTypes.find((definition) =>
    definition.extensions?.some((candidate) => normalizeSegment(candidate) === extension)
  )
  if (extensionMatch) {
    return extensionMatch
  }

  return defaultFileType
}

export function resolveFileTypeById(fileTypeId: string | null | undefined): FileTypeDefinition {
  if (!fileTypeId) {
    return defaultFileType
  }

  const fileType = fileTypes.find((definition) => definition.id === fileTypeId)
  return fileType ?? defaultFileType
}

function resolveDirectoryIcon(_path: string, isExpanded: boolean): EntryIconPresentation {
  return {
    icon: isExpanded ? 'mdiFolderOpen' : 'mdiFolder',
    tone: 'folder',
  }
}

/**
 * 项目里成"套"的资源各自占固定目录下的一层，并共用清单文件的配色：
 * 包在 `.opencard/packages/<作者>/<包名>/<版本>` 的作者层，图标集合在 `.opencard/icons/<Key>`。
 */
const MANAGED_DIRECTORY_PRESENTATIONS: readonly (readonly [string, EntryIconPresentation])[] = [
  [`${PROJECT_INTERNAL_DIRECTORY_NAME}/${PROJECT_PACKAGE_DIRECTORY}`, { icon: 'mdiPackageVariantClosed', tone: iconTone.config }],
  [`${PROJECT_INTERNAL_DIRECTORY_NAME}/${PROJECT_ICON_DIRECTORY}`, { icon: 'mdiStickerEmoji', tone: iconTone.config }],
]

/**
 * 落在这些目录里一层深的目录，按它们的内容显示：包目录显示包，图标集合目录显示图标，
 * `.ocobject` 文件夹不管在哪都显示物体。于是"更改"列表里一眼能认出哪一条是刚装的包、哪一条是刚导入的图标包；再深一层就按普通文件夹或文件显示。
 * 只有目录才套用这套呈现：图标集合与图标文件同处一层（`.opencard/icons/status.svg`），
 * 而改动列表里未跟踪的目录是一条以 `/` 结尾的整体条目，那里拿不到目录信息，所以把尾部的 `/` 也算作目录。
 */
function managedDirectoryPresentation(path: string, isDirectory: boolean): EntryIconPresentation | null {
  const normalized = path.replace(/\\/g, '/')
  const isDirectoryPath = isDirectory || normalized.endsWith('/')
  const segments = normalized.replace(/\/+$/, '').split('/').map(segment => segment.toLocaleLowerCase())
  if (isDirectoryPath && segments[segments.length - 1]?.endsWith(OBJECT_FOLDER_SUFFIX)) {
    return { icon: 'mdiCubeUnfolded', tone: iconTone.opencard }
  }
  for (const [marker, presentation] of MANAGED_DIRECTORY_PRESENTATIONS) {
    if (!isDirectoryPath && segments.slice(-2).join('/') === marker) return presentation
    if (isDirectoryPath && segments.slice(-3, -1).join('/') === marker) return presentation
  }
  return null
}

export function resolveEntryIcon(
  path: string,
  isDirectory: boolean,
  isExpanded = false,
  projectRoot?: string,
  registeredFontSources?: ReadonlySet<string>,
  registeredIconSources?: ReadonlySet<string>,
): EntryIconPresentation {
  const managed = managedDirectoryPresentation(path, isDirectory)
  if (managed) return managed

  if (isDirectory) {
    return resolveDirectoryIcon(path, isExpanded)
  }

  const fileType = resolveFileType(path, projectRoot)
  if (fileType.id === 'font'
    && projectRoot
    && registeredFontSources
    && !isRegisteredManagedSource(path, projectRoot, registeredFontSources)) {
    return {
      icon: 'mdiFormatFont',
      tone: 'muted',
    }
  }
  if (fileType.id === 'image'
    && projectRoot
    && registeredIconSources
    && !isRegisteredManagedSource(path, projectRoot, registeredIconSources)) {
    return { icon: 'mdiFileImageOutline', tone: 'muted' }
  }
  return {
    icon: fileType.icon,
    tone: fileType.iconTone,
  }
}

