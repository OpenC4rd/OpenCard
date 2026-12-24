/** 把一个容器块存成 .ocblock 文件：保存框默认停在项目的自定义块文件夹里。 */
import { getBlockProperty, type FlowContainerBlock, type SimpleContainerBlock } from '../../entities/card/model'
import { createOcBlockDocument, serializeOcBlock, type OcBlockDocument } from '../card-rendering/customBlockRuntime'
import { DEFAULT_CUSTOM_BLOCK_DIRECTORY } from '../workspace/model/projectStructure'
import { fileSystemService } from '../workspace/services/fileSystemService'

/** 取消保存时返回 false。 */
export async function saveCustomBlock(
  block: SimpleContainerBlock | FlowContainerBlock,
  publicFields: OcBlockDocument['publicFields'],
  { projectRoot, title, fileTypeName }: { projectRoot?: string | null, title: string, fileTypeName: string },
): Promise<boolean> {
  // 块按路径引用，文件名里不能有引用不认的字符
  const name = (getBlockProperty<string>(block, 'name') ?? '')
    .replace(/[<>:"/\\|?*#\u0000-\u001f]+/g, '_').replace(/^[. ]+|[. ]+$/g, '') || 'custom-block'
  const directory = projectRoot ? `${projectRoot}/${DEFAULT_CUSTOM_BLOCK_DIRECTORY}` : null
  // 保存框只认已经存在的文件夹
  if (directory) await fileSystemService.createDirectory(directory)
  const path = await fileSystemService.pickSavePath({
    title, fileTypeName, extensions: ['ocblock'],
    defaultPath: `${directory ? `${directory}/` : ''}${name}.ocblock`,
  })
  if (!path) return false
  await fileSystemService.writeFile(path, serializeOcBlock(createOcBlockDocument(block, publicFields)))
  return true
}
