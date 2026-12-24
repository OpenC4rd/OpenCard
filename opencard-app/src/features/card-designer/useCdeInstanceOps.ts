/** Card instance operations and their node collection projection. */
import { computed, ref, toRaw, watch, type Ref } from 'vue'
import type { CardDocument, CardInstanceRecord } from '../../entities/card/model'
import type {
  OcNode,
  OcNodeAction,
  OcNodeActionEvent,
  OcNodeCollection,
  OcNodeDropRefusal,
  OcNodeDropResolution,
  OcNodeExpansionEvent,
  OcNodeExpansionSyncEvent,
  OcNodeMoveEvent,
  OcNodeRenameCommitEvent,
  OcNodeSelectionEvent,
} from '../../shared/ui/node/node.types'
import {
  canInherit,
  countDependents,
  inheritFrom,
  OPEN_INHERITED_CARD_ACTION_PREFIX,
  stopInheriting,
} from './cdeInstanceInheritance'
import {
  combinedName, createCard, createCardId, createCombinedCard, listCombinations, type CombinationCard, type CombinationRequest,
} from './cdeCardCombination'
import { cdeNodeAction } from './cdeNodeAction'
import { cdeNodeName } from './cdeDisplayName'
import type { DisplayName } from '../workspace/model/projectDictionary'
import type { CdeDocumentChangeMode } from './useCdeDocumentState'

type InstanceActionSet = {
  rename: OcNodeAction
  duplicate: OcNodeAction
  remove: OcNodeAction
  includeInExport: OcNodeAction
  excludeFromExport: OcNodeAction
}

function createInstanceActions(translate: (messageKey: string) => string): InstanceActionSet {
  const rename = cdeNodeAction('rename', 'mdiPencilOutline', translate('cardDesigner.treeActions.rename'), { shortcut: 'block.rename' })
  const duplicate = cdeNodeAction('duplicate-instance', 'mdiNumeric2BoxMultipleOutline', translate('cardDesigner.dataTable.duplicateInstance'), { shortcut: 'instance.duplicate' })
  const remove = cdeNodeAction('delete-instance', 'mdiTrashCanOutline', translate('cardDesigner.dataTable.deleteInstance'), { shortcut: 'instance.delete' })
  return {
    rename,
    duplicate,
    remove,
    // 和块的显示/隐藏一样：图标是现在的状态，标题是点下去会做的事。
    includeInExport: cdeNodeAction('toggle-export', 'mdiPrinterOffOutline', translate('cardDesigner.inheritance.includeInExport')),
    excludeFromExport: cdeNodeAction('toggle-export', 'mdiPrinter', translate('cardDesigner.inheritance.excludeFromExport')),
  }
}

const INHERIT_ACTION_PREFIX = 'inherit-from:'

type UseCdeInstanceOpsOptions = {
  displayName?: DisplayName
  cardDoc: Ref<CardDocument | null>
  documentRevision: Readonly<Ref<number>>
  blueprintCardId: string
  selectedCardId: Ref<string | null>
  selectedCardKeys: Ref<string[]>
  translate: (messageKey: string, parameters?: Record<string, unknown>) => string
  refreshDocumentState: (structural?: boolean) => void
  markDocumentChanged: (mode?: CdeDocumentChangeMode, target?: string, structural?: boolean) => void
}

export function useCdeInstanceOps(options: UseCdeInstanceOpsOptions) {
  const selectedCard = computed<CardInstanceRecord | null>(() => {
    options.documentRevision.value
    if (!options.selectedCardId.value) return null
    return options.cardDoc.value?.instances?.find((instance) => instance.id === options.selectedCardId.value) ?? null
  })

  /** 卡牌下面的继承项是树上的另一种行，键和卡牌自己的 id 分开，按键查回两张牌。 */
  const inheritanceRows = computed(() => {
    options.documentRevision.value
    const instances = options.cardDoc.value?.instances ?? []
    const rows = new Map<string, { instance: CardInstanceRecord, parent: CardInstanceRecord }>()
    for (const instance of instances) {
      for (const id of instance.extends ?? []) {
        const parent = instances.find(candidate => candidate.id === id)
        if (parent) rows.set(`${instance.id}\u0000${id}`, { instance, parent })
      }
    }
    return rows
  })

  const dependentCount = computed(() => {
    options.documentRevision.value
    return options.cardDoc.value && selectedCard.value ? countDependents(options.cardDoc.value, selectedCard.value) : 0
  })

  /** 一次操作的对象：在选中的几张里点其中一张时是全部选中的，否则只有它自己。按树上的顺序。 */
  function targetInstances(key: string): CardInstanceRecord[] {
    const keys = options.selectedCardKeys.value.includes(key) ? options.selectedCardKeys.value : [key]
    return (options.cardDoc.value?.instances ?? []).filter(instance => keys.includes(instance.id))
  }

  function commitInstances(): void {
    options.refreshDocumentState(true)
    options.markDocumentChanged('action', 'instances', true)
  }

  function createInheritAction(instance: CardInstanceRecord): OcNodeAction {
    return cdeNodeAction('inherit', 'mdiArrowUp', options.translate('cardDesigner.inheritance.add'), {
      children: () => (options.cardDoc.value?.instances ?? [])
        .filter(candidate => options.cardDoc.value && canInherit(options.cardDoc.value, instance, candidate))
        .map(candidate => cdeNodeAction(`${INHERIT_ACTION_PREFIX}${candidate.id}`, 'mdiViewDashboardEditOutline',
          cdeNodeName(candidate.name?.trim() || candidate.id, options.displayName).label)),
    })
  }

  function createCombineAction(): OcNodeAction {
    return cdeNodeAction('combine', 'mdiMatrix', options.translate('cardDesigner.combination.open'))
  }

  function createItemActions(instance: CardInstanceRecord): readonly OcNodeAction[] {
    return [
      cdeNodeAction('create-inheriting', 'mdiPlus', options.translate('cardDesigner.inheritance.createFrom')),
      createCombineAction(),
      createInheritAction(instance),
    ]
  }

  const instanceTreeData = computed<OcNodeCollection>(() => {
    options.documentRevision.value
    // 卡牌都挂在母版下面，树形直接表达「卡牌基于母版」。
    const rootKeys = [options.blueprintCardId]
    const cardKeys: string[] = []
    const items = new Map<string, OcNode>()
    const actions = createInstanceActions(options.translate)

    items.set(options.blueprintCardId, {
      label: options.translate('cardDesigner.dataTable.blueprint'),
      visual: { type: 'icon', icon: 'mdiViewDashboard' },
      contextActions: () => [createCombineAction()],
    })

    for (const [index, instance] of (options.cardDoc.value?.instances ?? []).entries()) {
      const key = instance.id?.trim() || `instance-${index + 1}`
      const excluded = instance.excludeFromExport === 'true'
      const exportAction = excluded ? actions.includeInExport : actions.excludeFromExport
      cardKeys.push(key)
      items.set(key, {
        ...(excluded ? { tone: 'muted' as const } : {}),
        ...cdeNodeName(instance.name?.trim() || key, options.displayName),
        visual: { type: 'icon', icon: 'mdiViewDashboardEditOutline', ...(excluded ? { iconTone: 'muted' as const } : {}) },
        renamable: true,
        draggable: true,
        tail: [exportAction, actions.rename, actions.duplicate, actions.remove],
        contextActions: () => [
          exportAction,
          { type: 'divider', key: 'instance-edit-divider' },
          actions.rename,
          actions.duplicate,
          ...createItemActions(instance),
          { type: 'divider', key: 'instance-delete-divider' },
          actions.remove,
        ],
      })
    }

    const children = new Map([[options.blueprintCardId, cardKeys]])
    for (const [key, { instance, parent }] of inheritanceRows.value) {
      items.set(key, {
        ...cdeNodeName(parent.name?.trim() || parent.id, options.displayName),
        visual: { type: 'icon', icon: 'mdiArrowUp' },
        draggable: true,
        tail: [cdeNodeAction('stop-inheriting', 'mdiClose', options.translate('cardDesigner.inheritance.remove'))],
      })
      children.set(instance.id, [...children.get(instance.id) ?? [], key])
    }
    return { rootKeys, items, children }
  })

  const instanceTreeExpandedKeys = ref<string[]>([options.blueprintCardId])
  function handleInstanceExpansion(event: OcNodeExpansionEvent): void {
    const keys = instanceTreeExpandedKeys.value.filter(key => key !== event.key)
    instanceTreeExpandedKeys.value = event.expanded ? [...keys, event.key] : keys
  }
  function handleInstanceExpansionSync(event: OcNodeExpansionSyncEvent): void {
    instanceTreeExpandedKeys.value = event.expandedKeys
  }

  function selectInstance(keys: readonly string[]): void {
    const selectedKeys = keys.filter(key => key !== options.blueprintCardId
      && instanceTreeData.value.items.has(key) && !inheritanceRows.value.has(key))
    options.selectedCardKeys.value = selectedKeys.length > 0
      ? selectedKeys
      : keys.includes(options.blueprintCardId) ? [options.blueprintCardId] : []
    options.selectedCardId.value = options.selectedCardKeys.value[0] ?? null
  }

  function openInheritedCard(actionKey: string): void {
    if (actionKey.startsWith(OPEN_INHERITED_CARD_ACTION_PREFIX)) {
      selectInstance([actionKey.slice(OPEN_INHERITED_CARD_ACTION_PREFIX.length)])
    }
  }

  function handleInstanceSelection(event: OcNodeSelectionEvent): void {
    // 点继承项是去看那张牌本身。
    const row = inheritanceRows.value.get(event.triggerKey)
    selectInstance(row ? [row.parent.id] : event.selectedKeys)
  }

  function handleInstanceAction(event: OcNodeActionEvent): void {
    const row = inheritanceRows.value.get(event.key)
    if (row) {
      stopInheriting(row.instance, new Set([row.parent.id]))
      commitInstances()
      return
    }
    if (event.actionKey === 'toggle-export') return toggleExport(event.key)
    if (event.source !== 'context' || !options.selectedCardKeys.value.includes(event.key)) {
      selectInstance([event.key])
    }
    if (event.actionKey === 'duplicate-instance') duplicateInstance(event.key)
    else if (event.actionKey === 'delete-instance') deleteInstance(event.key)
    else if (event.actionKey === 'create-inheriting') createInstance(targetInstances(event.key))
    else if (event.actionKey === 'combine') {
      combinationCards.value = targetInstances(event.key).map(({ id, name }) => ({ id, name: name?.trim() || id }))
    } else if (event.actionKey.startsWith(INHERIT_ACTION_PREFIX)) {
      addInheritance(targetInstances(event.key), [event.actionKey.slice(INHERIT_ACTION_PREFIX.length)])
    }
  }

  function toggleExport(key: string): void {
    const targets = targetInstances(key)
    const excluded = targets.find(instance => instance.id === key)?.excludeFromExport === 'true'
    for (const instance of targets) {
      if (excluded) delete instance.excludeFromExport
      else instance.excludeFromExport = 'true'
    }
    commitInstances()
  }

  function addInheritance(targets: readonly CardInstanceRecord[], parentIds: readonly string[], index?: number): void {
    const document = options.cardDoc.value
    const changed = document ? targets.filter(instance => inheritFrom(document, instance, parentIds, index)) : []
    if (changed.length === 0) return
    instanceTreeExpandedKeys.value = [...new Set([...instanceTreeExpandedKeys.value, ...changed.map(instance => instance.id)])]
    commitInstances()
  }

  function handleInstanceRenameCommit(event: OcNodeRenameCommitEvent): void {
    renameInstance(event.key, event.name)
  }

  function denyDrop(reason: string, parameters?: Record<string, unknown>): OcNodeDropRefusal {
    return { denied: options.translate(`cardDesigner.dropDenied.${reason}`, parameters) }
  }

  /** 拖到那里会发生什么；提示和执行共用这一份。 */
  function resolveInstanceDrop({ keys, targetKey, position }: OcNodeMoveEvent): OcNodeDropResolution {
    const document = options.cardDoc.value
    if (!document) return null
    const hint = (key: string, parameters?: Record<string, unknown>) => options.translate(`cardDesigner.dropHints.${key}`, parameters)
    const nameOf = (card: CardInstanceRecord) => cdeNodeName(card.name?.trim() || card.id, options.displayName).label
    const dragged = inheritanceRows.value.get(keys[0] ?? '')
    const target = inheritanceRows.value.get(targetKey ?? '')
    if (dragged) {
      // 继承项只在自己那张牌里排序。
      if (target?.instance !== dragged.instance) return denyDrop('inheritanceOnly')
      const order = dragged.instance.extends ?? []
      const downwards = order.indexOf(dragged.parent.id) < order.indexOf(target.parent.id)
      const side = position !== 'inside' ? position : downwards ? 'after' : 'before'
      const next = order.filter(id => id !== dragged.parent.id)
      next.splice(next.indexOf(target.parent.id) + Number(side === 'after'), 0, dragged.parent.id)
      if (target.parent === dragged.parent || next.every((id, index) => id === order[index])) return denyDrop('here')
      return {
        label: hint(side, { name: nameOf(target.parent) }),
        landing: { targetKey, position: side },
        run: () => {
          dragged.instance.extends = next
          commitInstances()
        },
      }
    }
    const cards = document.instances.filter(instance => keys.includes(instance.id))
    // 拖到一张牌上、或拖进它的继承项之间，是让那张牌继承拖着的牌。
    const heir = target?.instance ?? (position === 'inside'
      ? document.instances.find(instance => instance.id === targetKey)
      : undefined)
    if (heir) {
      if (cards.includes(heir)) return denyDrop('inheritSelf')
      const parents = cards.filter(card => canInherit(document, heir, card))
      if (parents.length === 0) {
        const card = cards[0]
        if (!card) return null
        return denyDrop(heir.extends?.includes(card.id) ? 'inherited' : 'cycle', { heir: nameOf(heir), name: nameOf(card) })
      }
      const index = target && (heir.extends ?? []).indexOf(target.parent.id) + Number(position !== 'before')
      return {
        label: parents.length === 1
          ? hint('inherit', { heir: nameOf(heir), name: nameOf(parents[0]!) })
          : hint('inheritMany', { heir: nameOf(heir), count: parents.length }),
        ...(target && position === 'inside' ? { landing: { targetKey, position: 'after' as const } } : {}),
        run: () => addInheritance([heir], parents.map(card => card.id), index),
      }
    }
    return resolveInstanceReorder(document, cards, targetKey, position)
  }

  /** 卡牌只能在母版下面排序：拖到母版里面或紧贴母版之后都放到第一张，不能拖到母版之前。 */
  function resolveInstanceReorder(
    document: CardDocument,
    cards: readonly CardInstanceRecord[],
    targetKey: string | null,
    position: OcNodeMoveEvent['position'],
  ): OcNodeDropResolution {
    const rest = document.instances.filter(instance => !cards.includes(instance))
    const target = rest.find(instance => instance.id === targetKey)
    const onBlueprint = targetKey === options.blueprintCardId
    if (onBlueprint && position === 'before') return denyDrop('blueprint')
    if (!onBlueprint && targetKey !== null && !target) return denyDrop('here')
    const index = onBlueprint ? 0 : target ? rest.indexOf(target) + Number(position === 'after') : rest.length
    const next = [...rest.slice(0, index), ...cards, ...rest.slice(index)]
    if (next.every((instance, order) => instance === document.instances[order])) return denyDrop('here')
    const name = target && cdeNodeName(target.name?.trim() || target.id, options.displayName).label
    return {
      label: options.translate(`cardDesigner.dropHints.${onBlueprint ? 'toStart' : target ? position : 'toEnd'}`, { name }),
      run: () => {
        document.instances = next
        options.refreshDocumentState(true)
        options.selectedCardKeys.value = cards.map(card => card.id)
        options.selectedCardId.value = options.selectedCardKeys.value[0] ?? null
        options.markDocumentChanged('action', 'instances', true)
      },
    }
  }

  function handleInstanceMove(event: OcNodeMoveEvent): void {
    const plan = resolveInstanceDrop(event)
    if (plan && 'run' in plan) plan.run()
  }

  function renameInstance(instanceId: string, name: string): void {
    if (!options.cardDoc.value?.instances || instanceId === options.blueprintCardId) return
    const nextName = name.trim()
    if (!nextName) return
    const instance = options.cardDoc.value.instances.find((item) => item.id === instanceId)
    if (!instance || instance.name === nextName) return
    instance.name = nextName
    options.refreshDocumentState(true)
    options.markDocumentChanged('action', 'instances', true)
  }

  function createInstance(parents: readonly CardInstanceRecord[] = []): void {
    if (!options.cardDoc.value) return
    const nextIndex = (options.cardDoc.value.instances?.length ?? 0) + 1
    const nextInstance = createCard(parents.length > 1 ? combinedName(parents) : `新卡牌 ${nextIndex}`, parents)
    options.cardDoc.value.instances = [...(options.cardDoc.value.instances ?? []), nextInstance]
    includeNewInstanceInDataTableExport(options.cardDoc.value, nextInstance.id)
    options.selectedCardId.value = nextInstance.id
    options.selectedCardKeys.value = [nextInstance.id]
    options.refreshDocumentState(true)
    options.markDocumentChanged('action', 'instances', true)
  }

  /** 「生成组合」窗口的第一列；null 是没打开。 */
  const combinationCards = ref<CombinationCard[] | null>(null)

  /** 先补上列里新建的卡牌，再生成还没有的组合。 */
  function createCombinations({ columns, excludeFromExport }: CombinationRequest): void {
    const document = options.cardDoc.value
    combinationCards.value = null
    if (!document) return
    const combined = listCombinations(document.instances, columns)
      .filter(combination => !combination.exists)
      .map(({ cards }) => createCombinedCard(cards, document.instances))
    const parts = columns.flat()
    const created = parts
      .filter(part => !document.instances.some(instance => instance.id === part.id))
      .map(part => ({ ...createCard(part.name), id: part.id }))
    document.instances = [...document.instances, ...created, ...combined]
    for (const instance of [...created, ...combined]) includeNewInstanceInDataTableExport(document, instance.id)
    if (excludeFromExport) {
      for (const part of parts) document.instances.find(instance => instance.id === part.id)!.excludeFromExport = 'true'
    }
    commitInstances()
    selectInstance(combined.map(instance => instance.id))
  }

  /** 给的是母版时，从母版新建一张。 */
  function duplicateInstance(instanceId: string): void {
    if (instanceId === options.blueprintCardId) return createInstance()
    if (!options.cardDoc.value?.instances) return
    const sourceIds = options.selectedCardKeys.value.length > 1
      ? options.selectedCardKeys.value
      : [instanceId]
    const sources = sourceIds
      .map(id => options.cardDoc.value?.instances.find(instance => instance.id === id))
      .filter((instance): instance is CardInstanceRecord => Boolean(instance))
    if (sources.length === 0) return

    const duplicated = sources.map(source => ({
      ...structuredClone(toRaw(source)),
      type: 'card-instance' as const,
      id: createCardId(),
      name: `${source.name} 副本`,
    }))
    const sourceIndexes = sources
      .map(source => options.cardDoc.value!.instances.findIndex(instance => instance.id === source.id))
      .sort((a, b) => a - b)
    const insertionIndex = sourceIndexes[sourceIndexes.length - 1] + 1
    const nextInstances = [...options.cardDoc.value.instances]
    nextInstances.splice(insertionIndex, 0, ...duplicated)
    options.cardDoc.value.instances = nextInstances
    for (const instance of duplicated) includeNewInstanceInDataTableExport(options.cardDoc.value, instance.id)
    selectInstance(duplicated.map(instance => instance.id))
    options.refreshDocumentState(true)
    options.markDocumentChanged('action', 'instances', true)
  }

  function deleteInstance(instanceId: string): void {
    if (!options.cardDoc.value?.instances || instanceId === options.blueprintCardId) return
    const selectedIds = options.selectedCardKeys.value.length > 1
      ? options.selectedCardKeys.value
      : [instanceId]
    const deleteIds = new Set(selectedIds.filter(id => id !== options.blueprintCardId))
    if (deleteIds.size === 0) return
    const instances = options.cardDoc.value.instances
    const rest = instances.filter(instance => !deleteIds.has(instance.id))
    if (rest.length === instances.length) return
    // 选中的还在就不动；否则接着选后面那张，删到末尾时选前面那张，删光了才回到母版。
    const kept = options.selectedCardKeys.value.filter(key => !deleteIds.has(key))
    const lastDeleted = instances.reduce((last, instance, index) => deleteIds.has(instance.id) ? index : last, -1)
    const nearest = instances[lastDeleted + 1] ?? rest[rest.length - 1]
    options.cardDoc.value.instances = rest
    for (const instance of options.cardDoc.value.instances) stopInheriting(instance, deleteIds)
    if (options.cardDoc.value.dataTable?.exportInstanceIds) {
      options.cardDoc.value.dataTable.exportInstanceIds = options.cardDoc.value.dataTable.exportInstanceIds
        .filter(candidate => !deleteIds.has(candidate))
    }
    selectInstance(kept.length > 0 ? kept : [nearest?.id ?? options.blueprintCardId])
    options.refreshDocumentState(true)
    options.markDocumentChanged('action', 'instances', true)
  }

  watch(
    [instanceTreeData, options.selectedCardId, options.selectedCardKeys],
    ([treeData, selectedId, selectedKeys]) => {
      const validKeys = selectedKeys.filter(key => treeData.items.has(key) && key !== options.blueprintCardId)
      if (validKeys.length > 0) {
        if (selectedId !== validKeys[0]) options.selectedCardId.value = validKeys[0]
        if (validKeys.length !== selectedKeys.length) options.selectedCardKeys.value = validKeys
        return
      }
      const nextKey = selectedId && treeData.items.has(selectedId) ? selectedId : null
      const nextKeys = nextKey ? [nextKey] : []
      if (selectedKeys.length === nextKeys.length && selectedKeys.every((key, index) => key === nextKeys[index])) return
      options.selectedCardKeys.value = nextKeys
    },
    { immediate: true },
  )

  return {
    selectedCard,
    dependentCount,
    openInheritedCard,
    instanceTreeData,
    instanceTreeExpandedKeys,
    handleInstanceExpansion,
    handleInstanceExpansionSync,
    handleInstanceSelection,
    handleInstanceAction,
    handleInstanceRenameCommit,
    handleInstanceMove,
    resolveInstanceDrop,
    createInstance,
    combinationCards,
    createCombinations,
    renameInstance,
    duplicateInstance,
    deleteInstance,
  }
}

function includeNewInstanceInDataTableExport(document: CardDocument, instanceId: string): void {
  const configured = document.dataTable?.exportInstanceIds
  if (!configured || configured.includes(instanceId)) return
  configured.push(instanceId)
}
