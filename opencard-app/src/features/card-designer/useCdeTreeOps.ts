/** Card structure operations and their node collection projection. */
import { computed, toRaw, watch, type Ref } from 'vue'
import type { CardBlockPayload } from '../../shared/model/clipboard/cardBlockClipboard'
import {
  createBlock,
  getBlockProperty,
  setBlockProperty,
  type CardBlock,
  type CardDocument,
  type CardFace,
  type FlowContainerLocationInfo,
  type SimpleContainerLocationInfo,
} from '../../entities/card/model'
import {
  addBlockToContainer,
  isBlockContainer,
  isBlockPackaged,
  removeBlockFromContainer,
  visitCardBlockTree,
  type BlockContainer,
  type ParentLookup,
} from '../../entities/card/tree'
import { createSlotNamer } from '../../entities/card/slots'
import type {
  OcNode,
  OcNodeActionEvent,
  OcNodeCollection,
  OcNodeContextEntry,
  OcNodeDropResolution,
  OcNodeMoveEvent,
  OcNodeRenameCommitEvent,
  OcNodeSelectionEvent,
} from '../../shared/ui/node/node.types'
import { getBlockPresentation } from './blockPresentation'
import { createBlockActions, createLayerEntries, getAddedBlockType } from './cdeBlockActions'
import { moveBlockLayer } from './cdeBlockLayers'
export { createBlockAddActions } from './cdeBlockActions'
import type { CdeCanvasHiding } from './useCdeCanvasHiding'
import type { CdeDocumentChangeMode } from './useCdeDocumentState'
import { cdeNodeName, type DisplayName } from './cdeDisplayName'

type CardLocation = SimpleContainerLocationInfo | FlowContainerLocationInfo

type IndexedBlock = {
  block: CardBlock
  location: CardLocation
  order: number
}

type UseCdeTreeOpsOptions = {
  displayName?: DisplayName
  activeFace: Readonly<Ref<CardFace | null>>
  cardDoc?: Readonly<Ref<CardDocument | null>>
  documentRevision: Readonly<Ref<number>>
  parentLookup: Ref<ParentLookup>
  selectedBlockKeys: Ref<string[]>
  canvasHiding: CdeCanvasHiding
  getDefaultBlockName: (type: CardBlock['type']) => string
  translate: (messageKey: string, parameters?: Record<string, unknown>) => string
  refreshDocumentState: (structural?: boolean) => void
  markDocumentChanged: (mode?: CdeDocumentChangeMode, target?: string, structural?: boolean) => void
  exportCustomBlock?: (block: CardBlock) => void
  /** 删除前先问用户；同意后调用 run。 */
  confirmDelete?: (run: () => void) => void
}

export function useCdeTreeOps(options: UseCdeTreeOpsOptions) {
  const blockIndex = computed(() => {
    options.documentRevision.value
    const index = new Map<string, IndexedBlock>()
    let order = 0

    function visit(block: CardBlock, location: CardLocation): void {
      index.set(block.id, { block, location, order })
      order += 1
      if (!isBlockContainer(block)) return
      for (const child of block.children) visit(child.block, child.location)
    }

    for (const child of options.activeFace.value?.children ?? []) visit(child.block, child.location)
    return index
  })

  const blockTreeData = computed<OcNodeCollection>(() => {
    options.documentRevision.value
    const rootKeys: string[] = []
    const items = new Map<string, OcNode>()
    const children = new Map<string, readonly string[]>()
    const actions = createBlockActions(options.translate)

    function visit(block: CardBlock): void {
      const packaged = isBlockPackaged(block)
      const container = isBlockContainer(block)
      const childKeys = container && !packaged
        ? block.children.map((child) => child.block.id)
        : []
      const hidden = options.canvasHiding.hiddenBlockIds.value.has(block.id)
      const muted = hidden || getBlockProperty<string>(block, 'visible') === 'false'
      const presentation = getBlockPresentation(block.type)
      const visibilityAction = hidden ? actions.show : actions.hide
      const commands = container
        ? (packaged ? actions.packagedContainerCommands : actions.containerCommands)
        : actions.blockCommands
      const structureEntries: OcNodeContextEntry[] = container
        ? (packaged ? [actions.unpackage] : [actions.add, actions.package, actions.exportCustomBlock])
        : []
      const tail = block.type === 'custom-block'
        ? [block.source, visibilityAction, ...commands]
        : [visibilityAction, ...commands]
      items.set(block.id, {
        ...cdeNodeName(getBlockProperty<string>(block, 'name')?.trim() || block.id, options.displayName),
        visual: {
          type: 'icon',
          icon: packaged ? 'mdiPackageVariantClosed' : presentation.icon,
          iconTone: muted ? 'muted' : presentation.iconTone,
        },
        renamable: true,
        draggable: true,
        tail,
        contextActions: () => [
          visibilityAction,
          { type: 'divider', key: 'block-edit-divider' },
          actions.copyBlock,
          actions.pasteBlock,
          actions.rename,
          actions.duplicate,
          ...createLayerEntries(actions, options.parentLookup.value.get(block.id), block.id),
          { type: 'divider', key: 'block-structure-divider' },
          ...structureEntries,
          { type: 'divider', key: 'block-delete-divider' },
          actions.remove,
        ],
      })
      if (childKeys.length > 0) children.set(block.id, childKeys)
      if (container && !packaged) {
        for (const child of block.children) visit(child.block)
      }
    }

    for (const child of options.activeFace.value?.children ?? []) {
      rootKeys.push(child.block.id)
      visit(child.block)
    }
    return { rootKeys, items, children }
  })

  const selectedEntry = computed<IndexedBlock | null>(() => {
    if (options.selectedBlockKeys.value.length !== 1) return null
    const key = options.selectedBlockKeys.value[0]
    return key ? blockIndex.value.get(key) ?? null : null
  })
  const selectedBlock = computed(() => selectedEntry.value?.block ?? null)
  const selectedLocation = computed(() => selectedEntry.value?.location ?? null)

  function getBlockById(blockId: string): CardBlock | null {
    return blockIndex.value.get(blockId)?.block ?? null
  }

  function resolveVisibleBlockKey(blockId: string): string | null {
    let current = blockIndex.value.get(blockId)?.block ?? null
    if (!current) return null

    let visibleKey = current.id
    while (current) {
      const parent = options.parentLookup.value.get(current.id)
      if (!parent || parent.type === 'card-face') break
      if (isBlockPackaged(parent)) visibleKey = parent.id
      current = parent
    }
    return visibleKey
  }

  watch(
    [blockIndex, options.selectedBlockKeys],
    ([index, selectedKeys]) => {
      const nextKeys = normalizeVisibleSelectionKeys(selectedKeys, index)
      if (
        selectedKeys.length === nextKeys.length
        && selectedKeys.every((key, index) => key === nextKeys[index])
      ) return
      options.selectedBlockKeys.value = nextKeys
    },
    { immediate: true },
  )

  function selectKeys(keys: readonly string[]): void {
    options.selectedBlockKeys.value = normalizeVisibleSelectionKeys(keys, blockIndex.value)
  }

  function normalizeVisibleSelectionKeys(
    keys: readonly string[],
    index: ReadonlyMap<string, IndexedBlock>,
  ): string[] {
    const normalized: string[] = []
    const seen = new Set<string>()
    for (const key of keys) {
      const visibleKey = resolveVisibleBlockKey(key)
      if (!visibleKey || !index.has(visibleKey) || seen.has(visibleKey)) continue
      seen.add(visibleKey)
      normalized.push(visibleKey)
    }
    return normalized
  }

  function handleViewportBlockClick(blockId: string): void {
    selectKeys([blockId])
  }

  function clearSelection(): void {
    if (options.selectedBlockKeys.value.length > 0) options.selectedBlockKeys.value = []
  }

  function handleBlockSelection(event: OcNodeSelectionEvent): void {
    selectKeys(event.selectedKeys)
  }

  function handleBlockAction(event: OcNodeActionEvent): void {
    if (event.actionKey === 'delete' && options.selectedBlockKeys.value.includes(event.key)) {
      requestDeleteBlocks(options.selectedBlockKeys.value)
      return
    }
    selectKeys([event.key])
    executeBlockAction(event.actionKey, blockIndex.value.get(event.key)?.block ?? null)
  }

  function handleBlockRenameCommit(event: OcNodeRenameCommitEvent): void {
    renameBlock(event.key, event.name)
  }

  function handleBlockMove(event: OcNodeMoveEvent): void {
    const plan = resolveBlockDrop(event)
    if (plan && 'run' in plan) plan.run()
  }

  function handleRootAction(actionKey: string): void {
    if (actionKey === 'delete-selected') {
      requestDeleteBlocks(options.selectedBlockKeys.value)
      return
    }
    const target = actionKey.endsWith('-selected') ? selectedBlock.value : null
    executeBlockAction(actionKey, target)
  }

  function executeBlockAction(actionKey: string, target: CardBlock | null): void {
    const targetContainer: BlockContainer | null = target && isBlockContainer(target) && !isBlockPackaged(target)
      ? target
      : target ? null : options.activeFace.value
    const addedType = getAddedBlockType(actionKey)
    if (addedType) {
      if (targetContainer) createBlockAt(targetContainer, addedType)
      return
    }
    switch (actionKey) {
      case 'duplicate':
      case 'duplicate-selected':
        if (target) duplicateBlock(target)
        return
      case 'delete':
        if (target) requestDeleteBlocks([target.id])
        return
      case 'bring-forward':
      case 'bring-forward-selected':
      case 'send-backward':
      case 'send-backward-selected':
        if (target) stepBlockLayer(target, actionKey.startsWith('bring') ? 1 : -1)
        return
      case 'hide-block':
        if (target) options.canvasHiding.setBlockHidden(target.id, true)
        return
      case 'show-block':
        if (target) options.canvasHiding.setBlockHidden(target.id, false)
        return
      case 'package':
        if (target && isBlockContainer(target)) setBlockPackaged(target, true)
        return
      case 'unpackage':
        if (target && isBlockContainer(target)) setBlockPackaged(target, false)
        return
      case 'export-custom-block':
        if (target && (target.type === 'simple-container-block' || target.type === 'flow-container-block')) {
          options.exportCustomBlock?.(target)
        }
        return
    }
  }

  function setBlockPackaged(block: Exclude<BlockContainer, CardFace>, packaged: boolean): void {
    if (isBlockPackaged(block) === packaged) return
    if (packaged) block.packaged = 'true'
    else delete block.packaged
    options.refreshDocumentState(true)
    options.markDocumentChanged('action', 'structure-tree', true)
  }

  function renameBlock(key: string, name: string): void {
    const block = blockIndex.value.get(key)?.block
    const nextName = name.trim()
    if (!block || !nextName || getBlockProperty<string>(block, 'name') === nextName) return
    setBlockProperty(block, 'name', nextName)
    options.refreshDocumentState(true)
    options.markDocumentChanged('action', 'structure-tree', true)
  }

  /** 拖到那里会发生什么；提示和执行共用这一份。 */
  function resolveBlockDrop({ keys, targetKey, position }: OcNodeMoveEvent): OcNodeDropResolution {
    const selectedKeys = normalizeVisibleSelectionKeys(keys, blockIndex.value)
    const movedKeys = resolveTopLevelSelectionKeys(selectedKeys)
    const target = targetKey ? blockIndex.value.get(targetKey)?.block : null
    if (movedKeys.length === 0 || target === undefined) return null
    const name = blockTreeData.value.items.get(targetKey ?? '')?.label
    const deny = (reason: string) => ({ denied: options.translate(`cardDesigner.dropDenied.${reason}`, { name }) })
    if (targetKey && movedKeys.includes(targetKey)) return deny('here')
    if (targetKey && movedKeys.some(key => isDescendantOf(targetKey, key))) return deny('self')
    if (target && position === 'inside' && !isBlockContainer(target)) return deny('notContainer')
    if (target && position === 'inside' && isBlockPackaged(target)) return deny('packaged')

    const container = resolveTargetContainer(target, position)
    let insertionIndex = resolveInsertionIndex(target, container, position)
    if (!container || insertionIndex === null || isBlockPackaged(container)) return null

    const entries = movedKeys.flatMap((key) => {
      const indexed = blockIndex.value.get(key)
      const sourceContainer = options.parentLookup.value.get(key)
      const sourceIndex = sourceContainer?.children.findIndex(child => child.block.id === key) ?? -1
      return indexed && sourceContainer && sourceIndex >= 0
        ? [{ key, ...indexed, sourceContainer, sourceIndex }]
        : []
    })
    if (entries.length !== movedKeys.length) return null

    insertionIndex -= entries.filter(entry => (
      entry.sourceContainer === container && entry.sourceIndex < insertionIndex!
    )).length
    // 已经就在那个位置上，挪了等于没挪。
    if (entries.every((entry, offset) => (
      entry.sourceContainer === container && entry.sourceIndex === insertionIndex! + offset
    ))) return deny('here')

    return {
      label: options.translate(`cardDesigner.dropHints.${target ? position : 'toFace'}`, { name }),
      run: () => {
        for (const entry of entries) {
          removeBlockFromContainer(entry.sourceContainer, entry.key, options.parentLookup.value)
        }
        entries.forEach((entry, offset) => {
          const nextIndex = insertionIndex! + offset
          addBlockToContainer(
            container,
            entry.block,
            options.parentLookup.value,
            createDropLocation(entry.location, container, nextIndex),
            nextIndex,
          )
        })

        options.refreshDocumentState(true)
        selectKeys(selectedKeys)
        options.markDocumentChanged('action', 'structure-tree', true)
      },
    }
  }

  function resolveTopLevelSelectionKeys(keys: readonly string[]): string[] {
    const selected = new Set(keys)
    return [...selected]
      .filter((key) => {
        let parent = options.parentLookup.value.get(key)
        while (parent && parent.type !== 'card-face') {
          if (selected.has(parent.id)) return false
          parent = options.parentLookup.value.get(parent.id)
        }
        return true
      })
      .sort((left, right) => (
        (blockIndex.value.get(left)?.order ?? Number.MAX_SAFE_INTEGER)
        - (blockIndex.value.get(right)?.order ?? Number.MAX_SAFE_INTEGER)
      ))
  }

  function isDescendantOf(targetKey: string, ancestorKey: string): boolean {
    let current = blockIndex.value.get(targetKey)?.block ?? null
    while (current) {
      if (current.id === ancestorKey) return true
      const parent = options.parentLookup.value.get(current.id)
      current = parent && parent.type !== 'card-face' ? parent : null
    }
    return false
  }

  function resolveTargetContainer(target: CardBlock | null, position: 'before' | 'inside' | 'after'): BlockContainer | null {
    if (!target) return position === 'inside' ? options.activeFace.value : null
    if (position === 'inside') return isBlockContainer(target) && !isBlockPackaged(target) ? target : null
    return options.parentLookup.value.get(target.id) ?? null
  }

  function resolveInsertionIndex(
    target: CardBlock | null,
    targetContainer: BlockContainer | null,
    position: 'before' | 'inside' | 'after',
  ): number | null {
    if (!targetContainer) return null
    if (!target || position === 'inside') return targetContainer.children.length
    const targetIndex = targetContainer.children.findIndex((child) => child.block.id === target.id)
    if (targetIndex < 0) return null
    return position === 'before' ? targetIndex : targetIndex + 1
  }

  function createDropLocation(
    current: CardLocation,
    targetContainer: BlockContainer,
    insertionIndex: number,
  ): CardLocation {
    if (targetContainer.type === 'flow-container-block') {
      return {
        id: current.id ?? `flow-location-${crypto.randomUUID()}`,
        type: 'flow-container-location',
        index: String(insertionIndex),
        align: current.type === 'flow-container-location' ? current.align : undefined,
      }
    }
    if (current.type === 'simple-container-location') return { ...current }
    return {
      id: `simple-location-${crypto.randomUUID()}`,
      type: 'simple-container-location',
      anchor: 'lt',
      x: '0',
      y: '0',
    }
  }

  function createBlockAt(container: BlockContainer, type: CardBlock['type']): void {
    if (isBlockPackaged(container)) return
    const name = options.getDefaultBlockName(type).trim() || undefined
    let block: CardBlock
    switch (type) {
      case 'text-block':
        block = createBlock('text-block', { name })
        break
      case 'image-block':
        block = createBlock('image-block', { name })
        break
      case 'qrcode-block':
        block = createBlock('qrcode-block', { name })
        break
      case 'shape-block':
        block = createBlock('shape-block', { name })
        break
      case 'slot-block':
        block = createBlock('slot-block', { name, slot: createSlotNamer(options.cardDoc?.value)() })
        break
      case 'simple-container-block':
        block = createBlock('simple-container-block', { name })
        break
      case 'flow-container-block':
        block = createBlock('flow-container-block', { name })
        break
      case 'custom-block':
        block = createBlock('custom-block', { name })
        break
    }
    insertBlockAt(container, block)
  }

  function insertBlockAt(container: BlockContainer, block: CardBlock): void {
    if (isBlockPackaged(container)) return
    addBlockToContainer(container, block, options.parentLookup.value)
    options.refreshDocumentState(true)
    options.selectedBlockKeys.value = [block.id]
    options.markDocumentChanged('action', 'structure-tree', true)
  }

  function insertBlockAtRoot(block: CardBlock): boolean {
    const face = options.activeFace.value
    if (!face) return false
    addBlockToContainer(face, block, options.parentLookup.value)
    options.refreshDocumentState(true)
    options.selectedBlockKeys.value = [block.id]
    options.markDocumentChanged('action', 'structure-tree', true)
    return true
  }

  function exportSelectedBlockPayloads(): CardBlockPayload[] {
    const keys = resolveTopLevelSelectionKeys(
      normalizeVisibleSelectionKeys(options.selectedBlockKeys.value, blockIndex.value),
    )
    return keys.flatMap(key => {
      const entry = blockIndex.value.get(key)
      return entry ? [{
        block: structuredClone(toRaw(entry.block)),
        location: structuredClone(toRaw(entry.location)),
      }] : []
    })
  }

  function pasteBlockPayloads(payloads: readonly CardBlockPayload[]): string[] {
    if (payloads.length === 0) return []
    const target = selectedBlock.value
    const container = target && isBlockContainer(target) && !isBlockPackaged(target)
      ? target
      : target ? options.parentLookup.value.get(target.id) ?? null : options.activeFace.value
    if (!container || isBlockPackaged(container)) return []
    const insertionIndex = container.children.length
    const pastedIds: string[] = []
    payloads.forEach((payload, offset) => {
      const location = createDropLocation(payload.location, container, insertionIndex + offset)
      addBlockToContainer(container, payload.block, options.parentLookup.value, location, insertionIndex + offset)
      pastedIds.push(payload.block.id)
    })
    options.refreshDocumentState(true)
    options.selectedBlockKeys.value = pastedIds
    options.markDocumentChanged('action', 'clipboard-paste', true)
    return pastedIds
  }

  function requestDeleteBlocks(keys: readonly string[]): void {
    if (keys.length === 0) return
    if (options.confirmDelete) options.confirmDelete(() => deleteBlocks(keys))
    else deleteBlocks(keys)
  }

  function deleteBlocks(requestedKeys: readonly string[]): void {
    const keys = resolveTopLevelSelectionKeys(
      normalizeVisibleSelectionKeys(requestedKeys, blockIndex.value),
    )
    const targets = keys.flatMap((key) => {
      const container = options.parentLookup.value.get(key)
      return container?.children.some(child => child.block.id === key)
        ? [{ key, container }]
        : []
    })
    if (targets.length !== keys.length || targets.length === 0) return

    const deletedBlockIds = new Set<string>()
    for (const target of targets) {
      const removed = removeBlockFromContainer(target.container, target.key, options.parentLookup.value)
      if (!removed) continue
      visitCardBlockTree(removed, block => deletedBlockIds.add(block.id))
    }
    if (deletedBlockIds.size > 0) {
      for (const instance of options.cardDoc?.value?.instances ?? []) {
        for (const blockId of deletedBlockIds) delete instance.data[blockId]
      }
    }
    options.selectedBlockKeys.value = []
    options.refreshDocumentState(true)
    options.markDocumentChanged('action', 'structure-tree', true)
  }

  function stepBlockLayer(block: CardBlock, step: 1 | -1): void {
    const container = options.parentLookup.value.get(block.id)
    if (!container || !moveBlockLayer(container, block.id, step)) return
    options.refreshDocumentState(true)
    options.markDocumentChanged('action', 'structure-tree', true)
  }

  function duplicateBlock(block: CardBlock): void {
    const container = options.parentLookup.value.get(block.id)
    if (!container) return
    const sourceIndex = container.children.findIndex((child) => child.block.id === block.id)
    if (sourceIndex < 0) return
    const sourceChild = container.children[sourceIndex]
    const duplicated = cloneBlockWithNewIds(sourceChild.block)
    const insertionIndex = sourceIndex + 1
    const location = cloneLocationForDuplicate(sourceChild.location, container, insertionIndex)
    addBlockToContainer(container, duplicated, options.parentLookup.value, location, insertionIndex)
    options.refreshDocumentState(true)
    options.selectedBlockKeys.value = [duplicated.id]
    options.markDocumentChanged('action', 'structure-tree', true)
  }

  function cloneBlockWithNewIds(source: CardBlock): CardBlock {
    const raw = toRaw(source) as CardBlock
    const rootName = getBlockProperty<string>(raw, 'name')?.trim() || raw.id
    let duplicate: CardBlock
    try {
      duplicate = structuredClone(raw)
    } catch {
      duplicate = JSON.parse(JSON.stringify(raw)) as CardBlock
    }
    remapBlockIds(duplicate, true, rootName, createSlotNamer(options.cardDoc?.value))
    return duplicate
  }

  function remapBlockIds(block: CardBlock, root: boolean, rootName: string, nextSlot: () => string): void {
    block.id = `${block.type}-${crypto.randomUUID()}`
    if (root) setBlockProperty(block, 'name', `${rootName} 副本`)
    if (block.type === 'slot-block') block.slot = nextSlot()
    if (!isBlockContainer(block)) return
    for (const child of block.children) remapBlockIds(child.block, false, rootName, nextSlot)
  }

  function cloneLocationForDuplicate(
    location: CardLocation,
    targetContainer: BlockContainer,
    insertionIndex: number,
  ): CardLocation {
    if (targetContainer.type === 'flow-container-block') {
      return {
        id: `flow-location-${crypto.randomUUID()}`,
        type: 'flow-container-location',
        index: String(insertionIndex),
        align: location.type === 'flow-container-location' ? location.align : undefined,
      }
    }
    if (location.type === 'simple-container-location') {
      return { ...location, id: `simple-location-${crypto.randomUUID()}` }
    }
    return {
      id: `simple-location-${crypto.randomUUID()}`,
      type: 'simple-container-location',
      anchor: 'lt',
      x: '0',
      y: '0',
    }
  }

  return {
    blockTreeData,
    selectedBlock,
    selectedLocation,
    getBlockById,
    insertBlockAtRoot,
    exportSelectedBlockPayloads,
    pasteBlockPayloads,
    handleBlockSelection,
    handleBlockAction,
    handleBlockRenameCommit,
    handleBlockMove,
    resolveBlockDrop,
    selectBlockKeys: selectKeys,
    handleRootAction,
    handleViewportBlockClick,
    resolveVisibleBlockKey,
    clearSelection,
  }
}
