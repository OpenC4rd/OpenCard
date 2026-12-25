/** 项目：打开、新建、资料、文件、素材和字典。 */
import { getPathBasename, getPathDirectory, normalizePath } from '../../shared/model/filePath'
import { validateProjectName, type ProjectTemplateKey } from '../project-templates/model/projectTemplate'
import { useProjectTemplateStore } from '../project-templates/store/projectTemplateStore'
import { formatPackageCoordinate } from '../workspace/model/packageCoordinate'
import { parseProjectDictionaryText, serializeProjectDictionary } from '../workspace/model/projectDictionary'
import {
  parseProjectFontRegistryText,
  projectFontIdPattern,
  projectFontStyles,
  projectFontWeights,
  serializeProjectFontRegistry,
  type ProjectFont,
} from '../workspace/model/projectFontRegistry'
import { parseProjectIconRegistryText, serializeProjectIconRegistry } from '../workspace/model/projectIconRegistry'
import { PROJECT_ICON_FILE_EXTENSIONS, projectIconKeyPattern, type ProjectIcon } from '../workspace/model/projectIcons'
import { parseProjectMetadataText, serializeProjectMetadata, type ProjectProfile } from '../workspace/model/projectMetadata'
import {
  isProjectInternalRelativePath,
  PROJECT_DICTIONARY_FILE_NAME,
  PROJECT_FONT_REGISTRY_FILE_NAME,
  PROJECT_ICON_REGISTRY_PATH,
  PROJECT_PROFILE_FILE_NAME,
  projectIconSetDirectory,
} from '../workspace/model/projectStructure'
import { copyEntriesIntoDirectory } from '../workspace/services/copyIntoDirectory'
import { fileSystemService } from '../workspace/services/fileSystemService'
import { toBase64 } from './documentTools'
import {
  createProjectFile,
  editProjectText,
  projectRelativePath,
  readProjectText,
  refreshResource,
  requireProject,
  type McpHost,
} from './mcpHost'
import { defineTool, McpToolError, objectSchema, type McpSchema, type McpTool } from './mcpTool'

const text: McpSchema = { type: 'string' }
const pathSchema: McpSchema = { type: 'string', description: 'Project-relative path.' }
const IMAGE_TYPES: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
}
const MAX_IMAGE_BYTES = 5 << 20
const BINARY_FILE = /\.(?:ttf|otf|ttc|otc|woff2?|pdf|zip|ocpack|octemplate|xlsx|ico|icns|bmp|avif|mp[34]|wav)$/i
const NEEDS_USER =
  'OpenCard is waiting for the user: they must answer the open dialog (usually unsaved changes) in the app, then try again.'

/** 少了命名空间的 SVG 作为图片打不开，手写时又最容易漏。 */
const withSvgNamespace = (svg: string) => svg.replace(/<svg(?![^>]*\sxmlns=)/i, '<svg xmlns="http://www.w3.org/2000/svg"')
const extensionOf = (path: string) => /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? ''
const isAbsolute = (path: string) => /^(?:[a-z]:)?[\\/]/i.test(path)

/** `null` 删掉这一项，其余的盖上去。 */
function mergeRecord<T>(target: Record<string, T>, changes: Record<string, T | null>): void {
  for (const [key, value] of Object.entries(changes)) {
    const existing = Object.keys(target).find(candidate => candidate.toLowerCase() === key.toLowerCase()) ?? key
    if (value === null) delete target[existing]
    else target[existing] = value
  }
}

async function describeProject(host: McpHost) {
  const { project } = host
  const path = project.projectPath.value
  const missing = path !== '' && !(await fileSystemService.fileExists(path))
  if (!path || missing) {
    const templates = useProjectTemplateStore()
    await templates.load()
    return {
      open: false,
      ...(missing ? { note: `The project open in OpenCard, ${path}, was moved or deleted; open another one.` } : {}),
      recentProjects: host.recentProjects(),
      templates: templates.templates.value.map(({ key, name, description }) => ({ key, name, description })),
    }
  }
  const dictionary = project.projectDictionary.value
  return {
    open: true,
    path: project.projectPath.value,
    profile: project.projectProfile.value,
    documents: await host.exports.listDocuments(new AbortController().signal),
    dictionary: {
      active: dictionary?.active ?? null,
      keys: Object.keys(dictionary?.base ?? {}).length,
      languages: Object.keys(dictionary?.languages ?? {}),
    },
    fonts: Object.entries(project.projectFonts.value).map(([key, font]) => ({ value: `font:${key}`, name: font.name })),
    iconSets: project.projectIconSeries.value.map(({ key, name, icons }) => ({
      key,
      name,
      icons: icons.map(icon => `icon:${key}/${icon.iconKey}`),
    })),
    customBlocks: (await project.scanProjectEntries())
      .filter(({ isFile, name }) => isFile && name.toLowerCase().endsWith('.ocblock'))
      .map(({ name }) => normalizePath(name)),
    packages: [...project.projectResourcePackages.value.values()].map(({ coordinate }) => formatPackageCoordinate(coordinate)),
    exportProfiles: (await host.exports.listProfiles()).map(({ id, name, rule }) => ({ id, name, kind: rule.kind })),
    openEditors: host.sessions.value.map(({ state }) => ({
      path: state.path && project.getRelativeProjectPath(state.path),
      unsaved: state.isDirty,
    })),
  }
}

/** 应用自己管的文件里，只有这些可以直接写文本。 */
function assertWritable(path: string): void {
  if (path.toLowerCase().endsWith('.ocdocument')) throw new McpToolError('Use create_document and edit_document for card documents')
  if (BINARY_FILE.test(path) || IMAGE_TYPES[extensionOf(path)])
    throw new McpToolError('write_file writes text only; use import_files for binary files')
  if (!isProjectInternalRelativePath(path)) return
  const registries: string[] = [
    PROJECT_PROFILE_FILE_NAME,
    PROJECT_DICTIONARY_FILE_NAME,
    PROJECT_FONT_REGISTRY_FILE_NAME,
    PROJECT_ICON_REGISTRY_PATH,
  ]
  if (!registries.includes(path))
    throw new McpToolError(`${path} is managed by OpenCard; inside .opencard only these can be written: ${registries.join(', ')}`)
}

function createProjectTools(host: McpHost): McpTool[] {
  async function activate(path: string, entry?: string) {
    if (!(await host.activateProject(path, entry))) throw new McpToolError(NEEDS_USER)
    return { data: await describeProject(host) }
  }
  return [
    defineTool<object>({
      name: 'get_project',
      title: 'Project overview',
      readOnly: true,
      description:
        'Start here. Shows the open project: documents, languages, fonts, icons, packages, export profiles. With no project ' +
        'open, lists recent projects and templates.',
      run: async () => ({ data: await describeProject(host) }),
    }),
    defineTool<{ path: string }>({
      name: 'open_project',
      title: 'Open project',
      description: 'Open a project folder in OpenCard, closing the current one. May wait for the user to confirm dialogs in the app.',
      properties: { path: { type: 'string', description: 'Absolute folder path.' } },
      required: ['path'],
      run: async ({ path }) => {
        if (!isAbsolute(path) || !(await fileSystemService.fileExists(path)) || !(await fileSystemService.getFileInfo(path)).isDirectory) {
          throw new McpToolError(`"${path}" is not an existing absolute folder path`)
        }
        return await activate(normalizePath(path))
      },
    }),
    defineTool<{ name: string; parentPath: string; template?: string }>({
      name: 'create_project',
      title: 'Create project',
      description: 'Create a project folder from a template and open it, closing the current project.',
      properties: {
        name: { type: 'string', description: 'Project and folder name.' },
        parentPath: { type: 'string', description: 'Absolute path of the existing folder to create it in.' },
        template: { type: 'string', description: 'Template key from get_project, default "builtin:standard".' },
      },
      required: ['name', 'parentPath'],
      run: async ({ name, parentPath, template = 'builtin:standard' }) => {
        if (validateProjectName(name)) throw new McpToolError(`"${name}" cannot be used as a project name`)
        if (!isAbsolute(parentPath) || !(await fileSystemService.fileExists(parentPath)))
          throw new McpToolError(`"${parentPath}" is not an existing absolute folder path`)
        const store = useProjectTemplateStore()
        await store.load()
        const found = store.findTemplate(template as ProjectTemplateKey)
        if (!found)
          throw new McpToolError(`No template "${template}"; available: ${store.templates.value.map(({ key }) => key).join(', ')}`)
        const created = await store.createProject({ template: found, parentPath: normalizePath(parentPath), projectName: name })
        return await activate(created.path, created.entry)
      },
    }),
    defineTool<{ [key in 'name' | 'description' | 'version' | 'author' | 'cover']?: string | null } & { remoteResources?: unknown }>({
      name: 'update_project',
      title: 'Update project details',
      description:
        'Change project details. Omitted fields stay; null clears one. Cards can show name, description and version with ' +
        '{{project:name}} and so on.',
      properties: {
        ...Object.fromEntries(['name', 'description', 'version', 'author'].map(key => [key, { type: ['string', 'null'] }])),
        cover: { type: ['string', 'null'], description: 'Project-relative image path.' },
        remoteResources: {
          type: 'object',
          description:
            'Which web images cards may load: {"mode":"deny"}, {"mode":"allow-all"} or ' +
            '{"mode":"allowlist","allowedHosts":["example.com"]}.',
        },
      },
      run: async changes => {
        requireProject(host)
        let profile: ProjectProfile = {}
        const saved = await editProjectText(host, PROJECT_PROFILE_FILE_NAME, content => {
          const next: Record<string, unknown> = { ...parseProjectMetadataText(content) }
          mergeRecord<unknown>(next, changes)
          profile = next
          try {
            return serializeProjectMetadata(profile)
          } catch {
            throw new McpToolError('Those project details are not valid')
          }
        })
        return { data: { ...saved, profile } }
      },
    }),
    defineTool<{ path: string }>({
      name: 'show_in_opencard',
      title: 'Show in OpenCard',
      description: 'Open a project file in the OpenCard editor so the user can look at it.',
      properties: { path: pathSchema },
      required: ['path'],
      run: async ({ path: input }) => {
        const path = projectRelativePath(host, input)
        if (!path || !(await fileSystemService.fileExists(host.project.resolveProjectPath(path))))
          throw new McpToolError(`"${input}" does not exist`)
        await host.showFile(host.project.resolveProjectPath(path))
        return { data: { shown: path } }
      },
    }),
  ]
}

function createFileTools(host: McpHost): McpTool[] {
  const absolute = (path: string) => normalizePath(host.project.resolveProjectPath(path))
  const exists = (path: string) => fileSystemService.fileExists(absolute(path))
  function movablePath(input: string): string {
    const path = projectRelativePath(host, input)
    if (!path || isProjectInternalRelativePath(path))
      throw new McpToolError(`"${input}" is managed by OpenCard and cannot be moved or removed`)
    return path
  }
  return [
    defineTool<{ directory?: string }>({
      name: 'list_files',
      title: 'List files',
      readOnly: true,
      description: 'List project files recursively. Folders end with "/".',
      properties: { directory: { type: 'string', description: 'Only inside this project folder.' } },
      run: async ({ directory = '' }) => {
        const prefix = projectRelativePath(host, directory)
        const entries = await host.project.scanProjectEntries()
        return {
          data: entries
            .map(entry => `${entry.name.replace(/\\/g, '/')}${entry.isDirectory ? '/' : ''}`)
            .filter(path => (!prefix || path.startsWith(`${prefix}/`)) && !path.startsWith('.git/'))
            .sort(),
        }
      },
    }),
    defineTool<{ path: string }>({
      name: 'read_file',
      title: 'Read file',
      readOnly: true,
      description: 'Read a text file, or look at an image. Prefer read_document for card documents.',
      properties: { path: pathSchema },
      required: ['path'],
      run: async ({ path: input }) => {
        const path = projectRelativePath(host, input)
        const mimeType = IMAGE_TYPES[extensionOf(path)]
        if (mimeType) {
          const bytes = await fileSystemService.readBinaryFile(absolute(path))
          if (bytes.length > MAX_IMAGE_BYTES) throw new McpToolError(`${path} is larger than 5 MB`)
          return { data: { path }, images: [{ data: toBase64(bytes), mimeType }] }
        }
        const content = BINARY_FILE.test(path) ? null : await readProjectText(host, path)
        if (content === null || content.includes('\0')) throw new McpToolError(`${path} is not a text file`)
        return { data: content }
      },
    }),
    defineTool<{ path: string; content: string }>({
      name: 'write_file',
      title: 'Write text file',
      destructive: true,
      description:
        'Create or replace a text file such as Markdown rules or SVG artwork. Registries in .opencard are checked before writing.',
      properties: { path: pathSchema, content: text },
      required: ['path', 'content'],
      run: async ({ path: input, content: source }) => {
        const path = projectRelativePath(host, input)
        if (!path) throw new McpToolError('path is required')
        assertWritable(path)
        const content = extensionOf(path) === 'svg' ? withSvgNamespace(source) : source
        if ((await exists(path)) || isProjectInternalRelativePath(path))
          return { data: { path, ...(await editProjectText(host, path, () => content)) } }
        await createProjectFile(host, path, content)
        return { data: { path, saved: true } }
      },
    }),
    defineTool<{ from: string; to: string }>({
      name: 'move_file',
      title: 'Move or rename',
      description: 'Move or rename a file or folder. References to it in cards are not rewritten.',
      properties: { from: pathSchema, to: { type: 'string', description: 'New project-relative path, including the name.' } },
      required: ['from', 'to'],
      run: async ({ from: source, to: target }) => {
        const from = movablePath(source)
        const to = movablePath(target)
        if (!(await exists(from))) throw new McpToolError(`"${source}" does not exist`)
        if (await exists(to)) throw new McpToolError(`"${target}" already exists`)
        await fileSystemService.createDirectory(getPathDirectory(absolute(to)))
        await host.project.moveEntry(absolute(from), absolute(to))
        host.remapSessionPaths(absolute(from), absolute(to))
        await refreshResource(host, from, to)
        return { data: { path: to } }
      },
    }),
    defineTool<{ path: string }>({
      name: 'trash_file',
      title: 'Move to trash',
      destructive: true,
      description: 'Move a project file or folder to the system trash.',
      properties: { path: pathSchema },
      required: ['path'],
      run: async ({ path: input }) => {
        const path = movablePath(input)
        const root = absolute(path)
        if (!(await exists(path))) throw new McpToolError(`"${input}" does not exist`)
        const unsaved = host.sessions.value.find(
          ({ state }) => state.isDirty && state.path && (state.path === root || state.path.startsWith(`${root}/`)),
        )
        if (unsaved)
          throw new McpToolError(`${unsaved.state.name} has unsaved edits in OpenCard; ask the user to save or discard them first`)
        await host.project.trashFile(path)
        host.closeSessionsByPath(root)
        await refreshResource(host, path)
        return { data: { trashed: path } }
      },
    }),
    defineTool<{ sources: string[]; directory?: string }>({
      name: 'import_files',
      title: 'Import files',
      description:
        'Copy images, folders or other files from this computer into the project. Existing names are never overwritten. ' +
        '.ocpack resource packages are installed. Use add_font for fonts and add_icons for icons.',
      properties: {
        sources: { type: 'array', minItems: 1, items: text, description: 'Absolute paths.' },
        directory: { type: 'string', description: 'Target project folder, created if missing. Default: project root.' },
      },
      required: ['sources'],
      run: async ({ sources, directory = '' }) => {
        const target = projectRelativePath(host, directory)
        if (target && isProjectInternalRelativePath(target)) throw new McpToolError('Files cannot be imported into .opencard')
        const missing = []
        for (const source of sources) if (!isAbsolute(source) || !(await fileSystemService.fileExists(source))) missing.push(source)
        if (missing.length > 0) throw new McpToolError(`Not an existing absolute path: ${missing.join(', ')}`)
        const packages = sources.filter(source => extensionOf(source) === 'ocpack')
        for (const source of packages) await host.project.installResourcePackageFile(normalizePath(source))
        await fileSystemService.createDirectory(absolute(target))
        const { added, skipped, failed } = await copyEntriesIntoDirectory(
          fileSystemService,
          sources.filter(source => !packages.includes(source)),
          absolute(target),
        )
        await refreshResource(host, ...added)
        await host.project.readDirectoryEntries(target)
        return {
          data: {
            added: added.map(path => host.project.getRelativeProjectPath(path)),
            packages: packages.map(getPathBasename),
            skipped,
            failed,
          },
        }
      },
    }),
  ]
}

const fontFilesSchema = objectSchema(
  Object.fromEntries(
    projectFontWeights.map(weight => [weight, objectSchema(Object.fromEntries(projectFontStyles.map(style => [style, text])))]),
  ),
  [],
  'Font files by weight and style, e.g. {"normal":{"upright":"/abs/path/Font.ttf"}}. Paths are absolute.',
)

function createAssetTools(host: McpHost): McpTool[] {
  return [
    defineTool<{ key: string; name: string; files: Record<string, Record<string, string>> }>({
      name: 'add_font',
      title: 'Add project font',
      description: 'Copy font files into the project and register them as a family. Use the returned value as fontFamily.',
      properties: {
        key: { type: 'string', description: 'Lowercase letters, digits, dots and dashes.' },
        name: text,
        files: fontFilesSchema,
      },
      required: ['key', 'name', 'files'],
      run: async ({ key, name, files }) => {
        requireProject(host)
        if (!projectFontIdPattern.test(key)) throw new McpToolError(`"${key}" is not a valid key`)
        const taken = () => host.project.projectFonts.value[key]
        if (taken()) throw new McpToolError(`Font "${key}" already exists`)
        const imported: Record<string, Record<string, string>> = {}
        for (const [weight, styles] of Object.entries(files)) {
          for (const [style, path] of Object.entries(styles)) {
            if (!isAbsolute(path) || !(await fileSystemService.fileExists(path)))
              throw new McpToolError(`Not an existing absolute path: ${path}`)
            const { sources } = await host.project.importProjectFontFiles(path, 'rename-copy')
            ;(imported[weight] ??= {})[style] = sources[0]!
          }
        }
        if (Object.keys(imported).length === 0) throw new McpToolError('files needs at least one font file')
        const saved = await editProjectText(host, PROJECT_FONT_REGISTRY_FILE_NAME, content => {
          const registry = parseProjectFontRegistryText(content)
          if (!registry) throw new McpToolError('The font registry of this project cannot be read')
          return serializeProjectFontRegistry({
            ...registry,
            families: [...(registry.families ?? []), { key, name, files: imported } as ProjectFont],
          })
        })
        return { data: { ...saved, value: `font:${key}` } }
      },
    }),
    defineTool<{
      set: string
      setName?: string
      icons: { key: string; name?: string; svg?: string; source?: string; tint?: ProjectIcon['tint'] }[]
    }>({
      name: 'add_icons',
      title: 'Add icons',
      description:
        'Add icons to a project icon set, creating the set if needed. Give SVG markup or an image file. An icon with an ' +
        'existing key is replaced. ' +
        'Use them in rich text as @icon(key=set/key) or as an image source as icon:set/key.',
      properties: {
        set: { type: 'string', description: 'Set key: lowercase letters, digits, dots and dashes.' },
        setName: text,
        icons: {
          type: 'array',
          minItems: 1,
          items: objectSchema(
            {
              key: text,
              name: text,
              svg: { type: 'string', description: 'SVG markup with a viewBox.' },
              source: { type: 'string', description: `Absolute path of a ${PROJECT_ICON_FILE_EXTENSIONS.join('/')} file, instead of svg.` },
              tint: {
                type: 'string',
                enum: ['context', 'original'],
                description: 'SVG only. context (default): takes the text color. original: keeps its colors.',
              },
            },
            ['key'],
          ),
        },
      },
      required: ['set', 'icons'],
      run: async ({ set, setName, icons }) => {
        requireProject(host)
        const invalid = [set, ...icons.map(icon => icon.key)].find(key => !projectIconKeyPattern.test(key))
        if (invalid !== undefined) throw new McpToolError(`"${invalid}" is not a valid key`)
        for (const { key, svg, source } of icons) {
          if ((svg === undefined) === (source === undefined)) throw new McpToolError(`Icon "${key}" needs either svg or source`)
          if (svg !== undefined && !/<svg[\s>]/i.test(svg)) throw new McpToolError(`Icon "${key}": svg must be SVG markup`)
          if (source !== undefined && !(PROJECT_ICON_FILE_EXTENSIONS as readonly string[]).includes(extensionOf(source)))
            throw new McpToolError(`Icon "${key}": unsupported file type`)
          if (source !== undefined && (!isAbsolute(source) || !(await fileSystemService.fileExists(source))))
            throw new McpToolError(`Not an existing absolute path: ${source}`)
        }
        const directory = projectIconSetDirectory(set)
        await fileSystemService.createDirectory(host.project.resolveProjectPath(directory))
        const added: ProjectIcon[] = []
        for (const { key, name = key, svg, source, tint } of icons) {
          const path = `${directory}/${key}.${source ? extensionOf(source) : 'svg'}`
          const target = host.project.resolveProjectPath(path)
          if (source) await fileSystemService.copyFile(source, target)
          else await fileSystemService.writeFile(target, withSvgNamespace(svg!))
          added.push({ iconKey: key, name, source: path, tint: tint ?? 'context' })
        }
        const saved = await editProjectText(host, PROJECT_ICON_REGISTRY_PATH, content => {
          const series = [...(parseProjectIconRegistryText(content)?.iconSeries ?? [])]
          const position = series.findIndex(item => item.key.toLowerCase() === set)
          const current = series[position] ?? { key: set, name: setName ?? set, icons: [] }
          const next = {
            ...current,
            name: setName ?? current.name,
            icons: [...current.icons.filter(icon => !added.some(({ iconKey }) => iconKey === icon.iconKey.toLowerCase())), ...added],
          }
          series.splice(position < 0 ? series.length : position, 1, next)
          return serializeProjectIconRegistry({ iconSeries: series })
        })
        await refreshResource(host, ...added.map(({ source }) => source))
        return { data: { ...saved, icons: icons.map(({ key }) => `icon:${set}/${key}`) } }
      },
    }),
  ]
}

function createDictionaryTools(host: McpHost): McpTool[] {
  return [
    defineTool<object>({
      name: 'read_dictionary',
      title: 'Read dictionary',
      readOnly: true,
      description:
        'Read the project dictionary used for localization: base texts, per-language overrides, the active language and untranslated keys.',
      run: async () => {
        requireProject(host)
        const dictionary = parseProjectDictionaryText(await readProjectText(host, PROJECT_DICTIONARY_FILE_NAME))
        if (!dictionary) throw new McpToolError('The dictionary of this project cannot be read')
        const keys = Object.keys(dictionary.base ?? {})
        return {
          data: {
            active: dictionary.active ?? null,
            base: dictionary.base ?? {},
            languages: dictionary.languages ?? {},
            untranslated: Object.fromEntries(
              Object.entries(dictionary.languages ?? {}).map(([language, values]) => [language, keys.filter(key => !(key in values))]),
            ),
          },
        }
      },
    }),
    defineTool<{
      base?: Record<string, string | null>
      languages?: Record<string, Record<string, string | null> | null>
      active?: string | null
    }>({
      name: 'update_dictionary',
      title: 'Update dictionary',
      description:
        'Merge texts into the project dictionary. Every key needs a base text; languages override it. '
        + 'To render or export the base texts, register their language with no overrides, e.g. {"en":{}}. null removes a key or ' +
        'a whole language. ' +
        'Card fields show a text with {{dictionary:key}}. Render with language to check each translation fits.',
      properties: {
        base: {
          type: 'object',
          additionalProperties: { type: ['string', 'null'] },
          description: 'Texts by key, e.g. {"fireball.name":"Fireball"}.',
        },
        languages: {
          type: 'object',
          additionalProperties: { type: ['object', 'null'], additionalProperties: { type: ['string', 'null'] } },
          description: 'Translations by language, e.g. {"zh-CN":{"fireball.name":"火球术"}}.',
        },
        active: { type: ['string', 'null'], description: 'Language OpenCard shows and exports. null follows the app language.' },
      },
      run: async ({ base = {}, languages = {}, active }) => {
        requireProject(host)
        let counts = {}
        const saved = await editProjectText(host, PROJECT_DICTIONARY_FILE_NAME, content => {
          const current = parseProjectDictionaryText(content)
          if (!current) throw new McpToolError('The dictionary of this project cannot be read')
          const next = { active: current.active, base: { ...current.base }, languages: structuredClone(current.languages ?? {}) }
          mergeRecord(next.base, base)
          for (const [language, texts] of Object.entries(languages)) {
            if (texts === null) mergeRecord(next.languages, { [language]: null })
            else mergeRecord((next.languages[language] ??= {}), texts)
          }
          for (const texts of Object.values(next.languages)) {
            for (const [key, value] of Object.entries(base)) if (value === null) mergeRecord(texts, { [key]: null })
            const orphan = Object.keys(texts).find(key => !(key in next.base))
            if (orphan) throw new McpToolError(`"${orphan}" has a translation but no base text`)
          }
          if (active !== undefined) next.active = active ?? undefined
          if (next.active && !(next.active in next.languages)) throw new McpToolError(`There is no language "${next.active}"`)
          counts = { keys: Object.keys(next.base).length, languages: Object.keys(next.languages) }
          try {
            return serializeProjectDictionary(next)
          } catch {
            throw new McpToolError(
              'Keys use letters, digits, ".", "_" and "-" and cannot start with a digit; languages look like "en" or "zh-CN"',
            )
          }
        })
        return { data: { ...saved, ...counts } }
      },
    }),
  ]
}

export function createWorkspaceTools(host: McpHost): McpTool[] {
  return [...createProjectTools(host), ...createFileTools(host), ...createAssetTools(host), ...createDictionaryTools(host)]
}
