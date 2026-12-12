<!--
  选择器字段：字段里显示当前值，点开是一张带筛选的卡片，所有来源合在一棵树里。
  图片、字体、自定义块、文件路径字段都用它，各自只提供候选来源和当前值的显示。
-->
<template>
  <div ref="rootRef" class="picker-field">
    <OcFieldFrame full-width :readonly="readonly">
      <button ref="triggerRef" type="button" class="picker-field__trigger" :disabled="readonly"
        :aria-label="name" :aria-expanded="open" aria-haspopup="dialog"
        @click="togglePopover" @keydown="handleTriggerKeydown">
        <OcVisual class="picker-field__visual" :visual="visual" size="sm" />
        <span class="picker-field__value" :class="{ 'is-placeholder': !value }" :style="labelStyle">
          {{ value ? label : placeholder }}
        </span>
        <OcIcon class="picker-field__chevron" :class="{ 'is-open': open }" name="mdiChevronDown" size="sm" tone="muted" />
      </button>
      <template v-if="value && !readonly" #suffix>
        <OcButton icon-only size="sm" variant="ghost" icon="mdiClose" :aria-label="clearLabel" :data-tooltip="clearLabel"
          @click.stop="emit('update:value', '')" />
      </template>
    </OcFieldFrame>

    <OcOverlayMarker :group="pickerId" :anchor="triggerRef" :owner="rootRef" placement="bottom-start"
      :max-height="360" :open="open" @update:open="open = $event" @close="open = false">
      <OcCard v-slot="{ filter, clearFilter }" class="picker-field__popover" variant="plain" filterable="open"
        :title="name" :actions="manage ? [manage] : []" :style="popoverStyle" role="dialog" :aria-label="name"
        @action="runManage" @filter="handleFilter"
        @keydown.esc.capture.stop.prevent="closePopover(true)" @keydown.down="focusTree">
        <OcTree class="picker-field__tree" fill virtualized scroll-to-selection selection-mode="single" activation-mode="single-click"
          :data="data" :selected-keys="selectedKeys" :expanded-keys="expandedKeys" :filter="filter" :placeholder="emptyText"
          @clear-filter="clearFilter" @node-activate="activateNode($event.key)"
          @expansion-change="setExpanded($event.key, $event.expanded)" />
      </OcCard>
    </OcOverlayMarker>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, type CSSProperties } from 'vue'
import OcButton from '../../../../components/base/OcButton.vue'
import OcFieldFrame from '../../../../components/base/OcFieldFrame.vue'
import OcIcon from '../../../../components/base/OcIcon.vue'
import OcVisual from '../../../../components/base/OcVisual.vue'
import OcCard from '../../../../components/standard/OcCard.vue'
import OcOverlayMarker from '../../../../components/standard/OcOverlayMarker.vue'
import OcTree from '../../../../components/standard/OcTree.vue'
import type { OcActionDefinition } from '../../action/action.types'
import { resolveSelectionExpansion } from '../../node/nodeExpansion'
import type { OcNodeCollection, OcNodeKey } from '../../node/node.types'
import type { OcVisual as OcVisualModel } from '../../visual/visual.types'
import type { PickerSource } from './pickerSource'
import { useFieldPopover } from './useFieldPopover'

/** 弹层和字段对齐；字段太窄时至少这么宽，放得下标题栏和带缩进的名称。 */
const MIN_POPOVER_WIDTH = 280

const props = defineProps<{
  /** 字段名，也是弹层的标题。 */
  name: string
  value: string
  readonly?: boolean
  /** 当前值的显示名；没有值时显示 `placeholder`。 */
  label: string
  labelStyle?: CSSProperties
  placeholder: string
  visual: OcVisualModel
  /** 按顺序列在同一棵树里。 */
  sources: readonly PickerSource[]
  /** 标题栏上的「管理…」，点了先关掉弹层再执行。 */
  manage?: OcActionDefinition & { run: () => void }
  emptyText: string
  clearLabel: string
}>()
const emit = defineEmits<{ 'update:value': [value: string] }>()

const expandedKeys = ref<readonly OcNodeKey[]>([])
const popoverStyle = ref<CSSProperties>()
const {
  rootRef, triggerRef, pickerId, open, togglePopover, closePopover, handleTriggerKeydown, openPopover,
} = useFieldPopover('picker', {
  isReadonly: () => props.readonly,
  onOpen: prepare,
})

const data = computed<OcNodeCollection>(() => {
  const parts = props.sources.map(source => source.data)
  return {
    rootKeys: parts.flatMap(part => part.rootKeys),
    items: new Map(parts.flatMap(part => [...part.items])),
    children: new Map(parts.flatMap(part => [...part.children])),
  }
})
const selectedKeys = computed(() => props.value ? props.sources.flatMap(source => source.selectedKeys(props.value)) : [])

/** 每次打开都从头展开：各来源本身、只有一组时的那一组，以及已选项的上级。 */
function prepare(): void {
  popoverStyle.value = { width: `${Math.max(MIN_POPOVER_WIDTH, rootRef.value?.offsetWidth ?? 0)}px` }
  const { rootKeys, children } = data.value
  const opened = rootKeys.flatMap(key => [key, ...(children.get(key)?.length === 1 ? children.get(key)! : [])])
  const parents = new Map([...children].flatMap(([parent, keys]) => keys.map(key => [key, parent] as const)))
  expandedKeys.value = resolveSelectionExpansion({
    mode: 'expand', selectedKeys: selectedKeys.value, expandedKeys: opened, parents,
  }) ?? opened
  for (const source of props.sources) {
    void source.reveal?.(props.value).then(keys => { expandedKeys.value = [...new Set([...expandedKeys.value, ...keys])] })
  }
}

function setExpanded(key: OcNodeKey, expanded: boolean): void {
  if (expanded) props.sources.forEach(source => source.expand?.(key))
  expandedKeys.value = expanded ? [...new Set([...expandedKeys.value, key])] : expandedKeys.value.filter(candidate => candidate !== key)
}

function activateNode(key: OcNodeKey): void {
  for (const source of props.sources) {
    const value = source.valueOf(key)
    if (value === null) continue
    emit('update:value', value)
    closePopover(true)
    return
  }
  setExpanded(key, !expandedKeys.value.includes(key))
}

function handleFilter(query: string): void {
  if (query.trim()) for (const source of props.sources) void source.loadAll?.()
}

/** 在筛选框里按向下键进入列表。 */
function focusTree(event: KeyboardEvent): void {
  if (!(event.target instanceof HTMLInputElement)) return
  const row = (event.currentTarget as HTMLElement).querySelector<HTMLElement>('[role="treeitem"][tabindex="0"]')
  if (!row) return
  event.preventDefault()
  row.focus()
}

function runManage(): void {
  closePopover()
  props.manage?.run()
}

defineExpose({ activate: openPopover })
</script>

<style scoped>
.picker-field {
  flex: 1 1 auto;
  width: 100%;
  min-width: 0;
}

.picker-field__trigger {
  display: flex;
  width: 100%;
  min-width: 0;
  height: 100%;
  align-items: center;
  gap: var(--oc-space-xs);
  padding: var(--oc-field-content-padding, 0 var(--oc-space-xs));
  border: 0;
  outline: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: start;
  cursor: pointer;
  user-select: none;
  -webkit-user-select: none;
}

.picker-field__trigger:disabled {
  cursor: not-allowed;
}

.picker-field__visual {
  flex: 0 0 var(--oc-icon-size-md);
  width: var(--oc-icon-size-md);
  height: var(--oc-icon-size-md);
  font-size: var(--oc-icon-size-md);
  object-fit: contain;
}

.picker-field__value {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.picker-field__value.is-placeholder {
  color: var(--oc-fg-muted);
}

.picker-field__chevron {
  flex: 0 0 auto;
  transition: transform var(--oc-duration-quick) var(--oc-ease);
}

.picker-field__chevron.is-open {
  transform: rotate(180deg);
}

/* 高度随内容，到弹层上限后由树自己滚动。 */
.picker-field__popover {
  max-height: inherit;
}

.picker-field__tree {
  flex: 0 1 auto;
  height: auto;
}
</style>
