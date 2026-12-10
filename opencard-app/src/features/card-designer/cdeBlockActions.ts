/** 结构树节点上的操作菜单：新增块、复制粘贴、重命名、打包等。 */
import type { CardBlock } from '../../entities/card/model'
import type { OcNodeAction } from '../../shared/ui/node/node.types'
import { getBlockPresentation } from './blockPresentation'
import { cdeNodeAction } from './cdeNodeAction'

export type BlockActionSet = {
  show: OcNodeAction
  hide: OcNodeAction
  copyBlock: OcNodeAction
  pasteBlock: OcNodeAction
  rename: OcNodeAction
  duplicate: OcNodeAction
  remove: OcNodeAction
  add: OcNodeAction
  package: OcNodeAction
  unpackage: OcNodeAction
  blockCommands: readonly OcNodeAction[]
  containerCommands: readonly OcNodeAction[]
  packagedContainerCommands: readonly OcNodeAction[]
  exportCustomBlock: OcNodeAction
}

const BLOCK_ADD_ACTION_DEFINITIONS: readonly { key: string; type: CardBlock['type'] }[] = [
  { key: 'add-text-block', type: 'text-block' },
  { key: 'add-image-block', type: 'image-block' },
  { key: 'add-qrcode-block', type: 'qrcode-block' },
  { key: 'add-shape-block', type: 'shape-block' },
  { key: 'add-slot-block', type: 'slot-block' },
  { key: 'add-simple-container-block', type: 'simple-container-block' },
  { key: 'add-flow-container-block', type: 'flow-container-block' },
  { key: 'add-custom-block', type: 'custom-block' },
]

export function createBlockAddActions(translate: (messageKey: string) => string): OcNodeAction[] {
  return BLOCK_ADD_ACTION_DEFINITIONS.map(({ key, type }) => ({
    key,
    title: translate(`cardDesigner.blockNames.${type}`),
    ...getBlockPresentation(type),
  }))
}

export function createBlockActions(translate: (messageKey: string) => string): BlockActionSet {
  const copyBlock = cdeNodeAction('copy-block', 'mdiContentCopy', translate('cardDesigner.treeActions.copyBlock'), { shortcut: 'block.copy' })
  const pasteBlock = cdeNodeAction('paste-block', 'mdiContentCopy', translate('cardDesigner.treeActions.pasteBlock'), { shortcut: 'block.paste' })
  const rename = cdeNodeAction('rename', 'mdiPencilOutline', translate('cardDesigner.treeActions.rename'), { shortcut: 'block.rename' })
  const duplicate = cdeNodeAction('duplicate', 'mdiContentCopy', translate('cardDesigner.treeActions.duplicate'), { shortcut: 'block.duplicate' })
  const remove = cdeNodeAction('delete', 'mdiTrashCanOutline', translate('cardDesigner.treeActions.delete'), { shortcut: 'block.delete' })
  const add = cdeNodeAction('add', 'mdiPlus', translate('cardDesigner.treeActions.addChild'), { children: createBlockAddActions(translate) })
  const pack = cdeNodeAction('package', 'mdiPackageVariantClosed', translate('cardDesigner.treeActions.package'))
  const unpack = cdeNodeAction('unpackage', 'mdiPackageVariantClosed', translate('cardDesigner.treeActions.unpackage'))
  const exportCustomBlock = cdeNodeAction('export-custom-block', 'mdiToyBrickOutline', translate('cardDesigner.treeActions.exportCustomBlock'))

  return {
    show: cdeNodeAction('show-block', 'mdiEyeOffOutline', translate('cardDesigner.treeActions.show')),
    hide: cdeNodeAction('hide-block', 'mdiEyeOutline', translate('cardDesigner.treeActions.hide')),
    copyBlock,
    pasteBlock,
    rename,
    duplicate,
    remove,
    add,
    package: pack,
    unpackage: unpack,
    blockCommands: [copyBlock, pasteBlock, rename, duplicate, remove],
    containerCommands: [copyBlock, pasteBlock, rename, add, pack, exportCustomBlock, duplicate, remove],
    packagedContainerCommands: [rename, unpack, duplicate, remove],
    exportCustomBlock,
  }
}
