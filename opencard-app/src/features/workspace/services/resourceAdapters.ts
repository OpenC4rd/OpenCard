/**
 * 编辑器打开的是一个地址，可以是文件，也可以是文件夹；怎么读、怎么写由这里按地址声明，没有声明的就是普通文件。
 * 对编辑器来说内容始终是一份文本，撤销、保存和未保存标记都只认它，不知道背后有几个文件。
 */
import { parseCustomBlockRegistryText, serializeCustomBlockRegistry } from '../model/customBlockRegistry'
import { parseProjectDictionaryText, serializeProjectDictionary } from '../model/projectDictionary'
import { parseProjectFontRegistryText, serializeProjectFontRegistry } from '../model/projectFontRegistry'
import { parseProjectIconRegistryText, serializeProjectIconRegistry } from '../model/projectIconRegistry'
import { findProjectIconKeyConflicts } from '../model/projectIcons'
import { parseProjectMetadataText, serializeProjectMetadata } from '../model/projectMetadata'
import {
  PROJECT_CUSTOM_BLOCK_REGISTRY_FILE_NAME,
  PROJECT_DICTIONARY_FILE_NAME,
  PROJECT_FONT_REGISTRY_FILE_NAME,
  PROJECT_ICON_REGISTRY_PATH,
  PROJECT_INTERNAL_FILE_DEFAULTS,
  PROJECT_PROFILE_FILE_NAME,
} from '../model/projectStructure'
import type { FileSystemService } from './fileSystemService'
import { readProjectIconRegistry, writeProjectIconRegistry } from './projectIconUnits'
import { writeProjectManagementFile } from './projectStructureService'

export interface ResourceAdapter {
  read(): Promise<string>
  /** 写回去，返回规范化之后的内容。 */
  write(content: string): Promise<string>
}

type ProjectResourceAdapterOptions = {
  fs: FileSystemService
  root: () => string
  /** 写完让用到它的地方重新读；不给地址就整个环境重读。 */
  refresh: (address?: string) => Promise<unknown>
}

/** 键是相对项目根的地址。 */
export function createProjectResourceAdapters(
  { fs, root, refresh }: ProjectResourceAdapterOptions,
): Readonly<Record<string, ResourceAdapter>> {
  const writeText = (address: string, content: string) => writeProjectManagementFile(fs, root(), address, content)

  /** 一个文件，写之前先检查并规范化；磁盘上还没有时读到默认内容，保存了才真的建文件。 */
  function checkedFile<T>(
    address: keyof typeof PROJECT_INTERNAL_FILE_DEFAULTS,
    parse: (content: string) => T | null,
    serialize: (document: T) => string,
    refreshAfter: () => Promise<unknown> = () => refresh(address),
  ): ResourceAdapter {
    return {
      async read() {
        const path = `${root()}/${address}`
        return await fs.fileExists(path) ? await fs.readFile(path) : PROJECT_INTERNAL_FILE_DEFAULTS[address]!
      },
      async write(content) {
        const document = parse(content)
        if (!document) throw new Error(`Invalid content for ${address}`)
        const canonical = serialize(document)
        await writeText(address, canonical)
        await refreshAfter()
        return canonical
      },
    }
  }

  return {
    [PROJECT_PROFILE_FILE_NAME]: checkedFile(PROJECT_PROFILE_FILE_NAME, parseProjectMetadataText, serializeProjectMetadata),
    [PROJECT_DICTIONARY_FILE_NAME]: checkedFile(PROJECT_DICTIONARY_FILE_NAME, parseProjectDictionaryText, serializeProjectDictionary),
    [PROJECT_FONT_REGISTRY_FILE_NAME]: checkedFile(
      PROJECT_FONT_REGISTRY_FILE_NAME, parseProjectFontRegistryText, serializeProjectFontRegistry,
    ),
    [PROJECT_CUSTOM_BLOCK_REGISTRY_FILE_NAME]: checkedFile(
      PROJECT_CUSTOM_BLOCK_REGISTRY_FILE_NAME, parseCustomBlockRegistryText, serializeCustomBlockRegistry, () => refresh(),
    ),
    // 一个文件夹：每套图标各有清单，读时拼成一份，写时拆回各个文件夹。
    [PROJECT_ICON_REGISTRY_PATH]: {
      read: async () => serializeProjectIconRegistry((await readProjectIconRegistry(fs, root())).document),
      async write(content) {
        const document = parseProjectIconRegistryText(content)
        if (!document || findProjectIconKeyConflicts(document.iconSeries).length > 0) {
          throw new Error(`Invalid content for ${PROJECT_ICON_REGISTRY_PATH}`)
        }
        await writeProjectIconRegistry(fs, root(), document, writeText)
        await refresh(PROJECT_ICON_REGISTRY_PATH)
        return serializeProjectIconRegistry(document)
      },
    },
  }
}
