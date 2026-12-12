<!--
  使用说明：
  - 作为通用字段编辑器使用，输入 `inputs` 与 `sortMode`。
  - 字段更新/添加/重置/删除都通过事件上抛，不直接改写传入 record。

  职责边界：
  - 负责 schema 解析、分类展示（含本地化）、field 编辑器分派与“+ 添加字段”交互。
  - 只上抛编辑意图，不承载业务写回策略。

  主要输出事件：
  - `update-property`（字段更新意图）
  - `add-property`（字段新增意图）
  - `reset-property`（字段重置意图）
  - `delete-property`（字段删除意图）
  - `field-action`（宿主注入字段动作的选中意图）
-->
<template>
  <div ref="propertyEditorRoot" class="property-editor" :class="{ 'is-delete-mode': deleteMode }">
    <OcEmpty v-if="inputs.length === 0">{{ t('propertyEditor.emptySelection') }}</OcEmpty>
    <OcEmpty v-else-if="filter?.trim() && displayRows.length === 0">{{ t('app.menu.filterEmpty') }}</OcEmpty>
    <template v-else>
      <OcPanel padding="none" border="none" tone="transparent" gap="none">
        <div class="property-editor__rows">
          <template v-for="row in displayRows" :key="row.key">
            <header v-if="row.kind === 'source'" class="property-editor__source-header"
              :style="indentStyle(row.level)">
              <span class="property-editor__icon-slot" aria-hidden="true">
                <OcIcon name="mdiCodeBraces" size="md" tone="muted" />
              </span>
              <OcText class="property-editor__source-title" :truncate="true">{{ row.title }}</OcText>
            </header>

            <header v-else-if="row.kind === 'category' && row.category" class="property-editor__category-header"
              :style="indentStyle(row.level)"
              :tabindex="resolveCategoryActions(row.category).length > 0 ? 0 : undefined"
              @contextmenu="openCategoryMenu($event, row.category)"
              @keydown="openCategoryMenu($event, row.category)">
              <span class="property-editor__icon-slot" aria-hidden="true">
                <OcIcon :name="row.category.icon" size="md" tone="muted" />
              </span>
              <OcText class="property-editor__category-title" :truncate="true">{{ row.category.title }}</OcText>
              <span class="property-editor__category-actions">
                <OcActionButton v-for="action in resolveCategoryActions(row.category)" :key="action.key"
                  :action="action" size="sm" variant="ghost"
                  @select="handleCategoryAction($event, row.category)" />
              </span>
            </header>

            <div v-else-if="row.kind === 'field' && row.category && row.entry"
              class="property-editor__row"
              :style="indentStyle(row.level)"
              :class="{
                'is-revealed': revealedFieldIdentity === fieldIdentity(row.category.inputKey, row.entry.key),
                'is-stacked': isArrayPropertyFieldType(row.entry.definition.fieldType),
              }"
              :data-input-key="row.category.inputKey" :data-field-key="row.entry.key">
              <div class="property-editor__row-label">
                <OcIcon :name="getPropertyFieldIcon(row.entry.definition)" tone="muted" size="md" />
                <OcIcon v-if="fieldWarnings?.has(fieldIdentity(row.category.inputKey, row.entry.key))"
                  name="mdiAlertOutline" tone="warning" size="sm"
                  :data-tooltip="fieldWarnings.get(fieldIdentity(row.category.inputKey, row.entry.key))" />
                <PropertyFieldLabel :label="row.entry.label" :field-key="row.entry.key" :copyable="copyableFieldKeys" />
              </div>
              <div class="property-editor__value">
                <span v-if="row.entry.readonly && row.entry.definition.fieldType !== 'boolean'" class="property-editor__readonly-value">
                  {{ formatPropertyFieldReadonlyValue(row.entry.definition, row.entry.value) }}
                </span>
                <PropertyFieldRenderer v-else
                  :ref="component => setFieldRendererRef(fieldIdentity(row.category!.inputKey, row.entry!.key), component)"
                  class="entry-control"
                  :definition="row.entry.definition"
                  :value="row.entry.value"
                  :editor-id="resolveFieldEditorState(row.category.inputKey, row.entry).editorId"
                  :capabilities="capabilities"
                  @update:value="handleFieldValueUpdate(row.category.inputKey, row.entry, $event)"
                  @preview:value="emit('preview-property', { key: row.category.inputKey, fieldKey: row.entry.fieldKey, value: $event })"
                  @cancel:value="emit('cancel-property', { key: row.category.inputKey, fieldKey: row.entry.fieldKey })"
                />
                <OcActionBar v-if="!row.entry.readonly" :items="resolveFieldActions(row.category.inputKey, row.entry)"
                  overflow="none" @select="handleFieldAction(row.category.inputKey, row.entry, $event.key)" />
                <span v-if="row.entry.tail" class="property-editor__tail">
                  <template v-for="(part, index) in normalizeNodeTail(row.entry.tail)"
                    :key="typeof part === 'string' ? `text:${index}` : `part:${index}`">
                    <OcText v-if="typeof part === 'string'" tone="muted" size="xs">{{ part }}</OcText>
                    <span v-else-if="part.type === 'badge'" class="property-editor__tail-badge" role="img"
                      :aria-label="part.label" :data-tooltip="part.label">
                      <OcIcon :name="part.icon" :tone="part.tone" size="sm" />
                    </span>
                  </template>
                </span>
              </div>
            </div>
          </template>
        </div>
      </OcPanel>
    </template>
    <OcContextMenu :menu="contextMenu" />
  </div>
</template>

<script setup lang="ts">
// Vue 基础能力与依赖组件。
import { computed, nextTick, onBeforeUnmount, ref, toRef, type CSSProperties } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  isArrayPropertyFieldType,
  type PropertyEditorBindingInterpreter,
  type PropertyEditorCategoryDefinition,
  type PropertyEditorFieldActionIntent,
  type PropertyEditorFieldIntent,
  PropertyEditorInput,
  PropertyEditorAddMutation,
  PropertyEditorMutation,
  PropertyEditorSortMode,
  PropertyFieldCapabilities,
} from './propertyEditor.types'
import { isPropertyRemovable } from './propertyRemovability'
import {
  usePropertyEditorView,
  type PropertyEditorCategoryView,
  type PropertyEditorEntry,
} from './usePropertyEditorView'
import { formatPropertyFieldReadonlyValue, getPropertyFieldIcon } from './propertyFieldRegistry'
import OcEmpty from '../../../components/base/OcEmpty.vue'
import OcActionButton from '../../../components/standard/OcActionButton.vue'
import OcContextMenu from '../../../components/standard/OcContextMenu.vue'
import type { OcActionDefinition } from '../action/action.types'
import OcIcon from '../../../components/base/OcIcon.vue'
import OcText from '../../../components/base/OcText.vue'
import OcPanel from '../../../components/base/OcPanel.vue'
import OcActionBar from '../../../components/standard/OcActionBar.vue'
import PropertyFieldLabel from './PropertyFieldLabel.vue'
import PropertyFieldRenderer from './PropertyFieldRenderer.vue'
import { createPropertyFieldEditorModeAction, usePropertyFieldEditorModes } from './propertyFieldEditorMode'
import { useContextMenu } from '../useContextMenu'
import { normalizeNodeTail } from '../node/node.types'

// 输出事件协议。
const emit = defineEmits<{
  (e: 'update-property', payload: PropertyEditorMutation): void
  (e: 'preview-property', payload: PropertyEditorMutation): void
  (e: 'cancel-property', payload: PropertyEditorFieldIntent): void
  (e: 'add-property', payload: PropertyEditorAddMutation): void
  (e: 'reset-property', payload: PropertyEditorFieldIntent): void
  (e: 'delete-property', payload: PropertyEditorFieldIntent): void
  (e: 'field-action', payload: PropertyEditorFieldActionIntent): void
  /** 要定位或新增的属性会被筛掉，请调用方清空筛选。 */
  (e: 'clear-filter'): void
}>()

// 组件输入协议。
const props = defineProps<{
  inputs: readonly PropertyEditorInput[]
  categories?: ReadonlyMap<string, PropertyEditorCategoryDefinition>
  sortMode: PropertyEditorSortMode
  /** 只显示名称或 Key 包含它的属性。 */
  filter?: string
  bindingInterpreter?: PropertyEditorBindingInterpreter
  /** 整体关闭字段的原始字符串编辑器切换；删除模式下同样整体关闭；字段定义上的同名字段可单独覆盖。默认开启。 */
  disallowRawStringEditor?: boolean
  deleteMode?: boolean
  fieldWarnings?: ReadonlyMap<string, string>
  /** 重置与删除回到哪里只有调用方知道；不传时用中性文案。 */
  fieldActionLabels?: { reset?: string; delete?: string }
  /** 属性 Key 对用户有意义时开启：点属性名复制 Key。 */
  copyableFieldKeys?: boolean
  capabilities?: PropertyFieldCapabilities
}>()

const { t } = useI18n()

const fieldEditorModes = usePropertyFieldEditorModes()

const addFieldActionText = computed(() => t('propertyEditor.actions.addField'))
const resetFieldActionText = computed(() => props.fieldActionLabels?.reset ?? t('propertyEditor.actions.reset'))
const deleteFieldActionText = computed(() => props.fieldActionLabels?.delete ?? t('propertyEditor.actions.delete'))
const ADD_PROPERTY_ACTION_KEY = 'add-property'
const ADD_PROPERTY_FIELD_ACTION_PREFIX = 'add-property:'
const propertyEditorRoot = ref<HTMLElement | null>(null)
const revealedFieldIdentity = ref<string | null>(null)
const fieldRendererRefs = new Map<string, { activate: () => boolean | Promise<boolean> }>()
let revealHighlightTimer: ReturnType<typeof setTimeout> | null = null

function setFieldRendererRef(identity: string, component: unknown): void {
  const handle = component as { activate?: () => boolean | Promise<boolean> } | null
  if (handle?.activate) fieldRendererRefs.set(identity, { activate: handle.activate })
  else fieldRendererRefs.delete(identity)
}

const { displaySources } = usePropertyEditorView({
  inputs: toRef(props, 'inputs'),
  categories: computed(() => props.categories ?? new Map()),
  sortMode: toRef(props, 'sortMode'),
  filter: () => props.filter,
  otherCategory: computed(() => ({
    title: t('propertyEditor.categories.uncategorized'),
    icon: 'mdiFileTreeOutline',
  })),
})

/**
 * 拍平后的一行。三层在 DOM 上是同级兄弟行、共用同一个间距容器，
 * 差别只有 `level`（缩进等级）和行的内容，与 OcTree 的可见节点列表一致。
 */
interface PropertyEditorDisplayRow {
  key: string
  kind: 'source' | 'category' | 'field'
  level: 0 | 1 | 2
  title: string
  /** 分类行自身，以及属性行所属的分类。 */
  category: PropertyEditorCategoryView | null
  /** 属性行的字段条目。 */
  entry: PropertyEditorEntry | null
}

const displayRows = computed<PropertyEditorDisplayRow[]>(() => {
  const rows: PropertyEditorDisplayRow[] = []
  for (const source of displaySources.value) {
    if (source.title) {
      rows.push({
        key: `source:${source.key}`,
        kind: 'source',
        level: 0,
        title: source.title,
        category: null,
        entry: null,
      })
    }
    for (const category of source.categories) {
      rows.push({
        key: `category:${source.key}:${category.key}`,
        kind: 'category',
        level: 1,
        title: category.title,
        category,
        entry: null,
      })
      for (const entry of category.entries) {
        rows.push({
          key: `field:${source.key}:${category.key}:${entry.key}`,
          kind: 'field',
          level: 2,
          title: entry.label,
          category,
          entry,
        })
      }
    }
  }
  return rows
})

/** 行只带自己的缩进等级，缩进步进由 CSS 的 --oc-indent-step 决定。 */
function indentStyle(level: PropertyEditorDisplayRow['level']): CSSProperties {
  return { '--property-indent': String(level) } as CSSProperties
}

function emitPropertyValue(sourceKey: string, fieldKey: string, value: unknown): void {
  emit('update-property', { key: sourceKey, fieldKey, value })
}

function fieldIdentity(inputKey: string, fieldKey: string): string {
  return `${inputKey}\u0000${fieldKey}`
}

function resolveFieldEditorState(inputKey: string, entry: PropertyEditorEntry) {
  return fieldEditorModes.resolve({
    identity: fieldIdentity(inputKey, entry.key),
    definition: entry.definition,
    value: entry.value,
    bindingInterpreter: props.bindingInterpreter,
    disallowRawStringEditor: props.disallowRawStringEditor || props.deleteMode,
  })
}

function resolveFieldActions(inputKey: string, entry: PropertyEditorEntry): OcActionDefinition[] {
  const actions: OcActionDefinition[] = []
  const modeAction = createPropertyFieldEditorModeAction(
    resolveFieldEditorState(inputKey, entry),
    entry.definition,
    {
      useFieldEditor: t('propertyEditor.bindings.useFieldEditor'),
      useRawStringEditor: t('propertyEditor.bindings.useRawEditor'),
    },
  )
  if (modeAction) actions.push(modeAction)
  if (entry.definition.resettable) {
    actions.push({ key: 'reset-property', icon: 'mdiUndoVariant', title: resetFieldActionText.value })
  }
  if (props.deleteMode && isPropertyRemovable(entry.definition)) {
    actions.push({
      key: 'delete-property',
      icon: 'mdiTrashCanOutline',
      iconTone: 'danger',
      title: deleteFieldActionText.value,
    })
  }
  return [...actions, ...entry.definition.actions ?? []]
}

function handleFieldAction(inputKey: string, entry: PropertyEditorEntry, actionKey: string): void {
  const identity = fieldIdentity(inputKey, entry.key)
  if (fieldEditorModes.select(identity, actionKey)) return
  if (actionKey === 'reset-property') emitResetProperty(inputKey, entry.fieldKey)
  else if (actionKey === 'delete-property') emitDeleteProperty(inputKey, entry.fieldKey)
  else emit('field-action', { key: inputKey, fieldKey: entry.fieldKey, actionKey })
}

function handleFieldValueUpdate(inputKey: string, entry: PropertyEditorEntry, value: unknown): void {
  const identity = fieldIdentity(inputKey, entry.key)
  if (resolveFieldEditorState(inputKey, entry).editorId === 'raw-string') {
    fieldEditorModes.preserveRawString(identity)
  }
  emitPropertyValue(inputKey, entry.fieldKey, value)
}

// 添加字段与重置交互。
function resolveCategoryActions(category: PropertyEditorCategoryView): OcActionDefinition[] {
  const actions: OcActionDefinition[] = []
  if (category.addableFields.length > 0) {
    actions.push({
      key: ADD_PROPERTY_ACTION_KEY,
      icon: 'mdiPlus',
      title: `${addFieldActionText.value} (${category.addableFields.length})`,
      children: category.addableFields.map((field) => ({
        key: `${ADD_PROPERTY_FIELD_ACTION_PREFIX}${field.key}`,
        icon: getPropertyFieldIcon(field.definition),
        title: field.label,
      })),
    })
  }
  return actions
}

function handleCategoryAction(payload: { key: string }, category: PropertyEditorCategoryView): void {
  if (!payload.key.startsWith(ADD_PROPERTY_FIELD_ACTION_PREFIX)) {
    return
  }

  const fieldKey = payload.key.slice(ADD_PROPERTY_FIELD_ACTION_PREFIX.length)
  const field = category.addableFields.find((item) => item.key === fieldKey)
  if (!field) {
    return
  }

  if (props.filter) emit('clear-filter')
  emit('add-property', { key: category.inputKey, fieldKey: field.key })
}

const contextMenu = useContextMenu()

function openCategoryMenu(event: MouseEvent | KeyboardEvent, category: PropertyEditorCategoryView): void {
  contextMenu.trigger(event, () => resolveCategoryActions(category), key => handleCategoryAction({ key }, category))
}

function emitDeleteProperty(sourceKey: string, fieldKey: string): void {
  emit('delete-property', { key: sourceKey, fieldKey })
}

function emitResetProperty(key: string, fieldKey: string): void {
  emit('reset-property', { key, fieldKey })
}

// 字段默认值策略。
function findFieldRow(inputKey: string, fieldKey: string): HTMLElement | null {
  const rows = propertyEditorRoot.value?.querySelectorAll<HTMLElement>(
    '.property-editor__row[data-input-key][data-field-key]',
  ) ?? []
  return Array.from(rows).find((row) =>
    row.dataset.inputKey === inputKey && row.dataset.fieldKey === fieldKey
  ) ?? null
}

async function locateFieldRow(inputKey: string, fieldKey: string): Promise<HTMLElement | null> {
  await nextTick()
  const row = findFieldRow(inputKey, fieldKey)
  if (row || !props.filter) return row
  emit('clear-filter')
  await nextTick()
  return findFieldRow(inputKey, fieldKey)
}

function toCodeUnitOffset(value: string, characterOffset: number): number {
  return Array.from(value).slice(0, characterOffset).join('').length
}

function focusFieldControl(row: HTMLElement, characterOffset?: number): void {
  const control = row.querySelector<HTMLElement>(
    '.entry-control input:not([type="hidden"]), .entry-control textarea, .entry-control select, '
      + '.entry-control button:not([disabled]), .entry-control [tabindex]:not([tabindex="-1"])',
  )
  control?.focus()
  if (
    characterOffset !== undefined
    && (control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement)
  ) {
    const selectionOffset = toCodeUnitOffset(control.value, characterOffset)
    try {
      control.setSelectionRange(selectionOffset, selectionOffset)
    } catch {
      // Some non-text input types expose setSelectionRange but reject calls.
    }
  }
}

function highlightField(inputKey: string, fieldKey: string): void {
  revealedFieldIdentity.value = fieldIdentity(inputKey, fieldKey)
  if (revealHighlightTimer) clearTimeout(revealHighlightTimer)
  revealHighlightTimer = setTimeout(() => {
    revealedFieldIdentity.value = null
    revealHighlightTimer = null
  }, 1600)
}

async function revealField(
  inputKey: string,
  fieldKey: string,
  characterOffset?: number,
): Promise<boolean> {
  const row = await locateFieldRow(inputKey, fieldKey)
  if (!row) return false

  row.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  focusFieldControl(row, characterOffset)
  highlightField(inputKey, fieldKey)
  return true
}

async function activateField(inputKey: string, fieldKey: string): Promise<boolean> {
  const row = await locateFieldRow(inputKey, fieldKey)
  if (!row) return false

  row.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  highlightField(inputKey, fieldKey)
  const activated = await fieldRendererRefs.get(fieldIdentity(inputKey, fieldKey))?.activate()
  if (!activated) focusFieldControl(row)
  return true
}

defineExpose({ revealField, activateField })

onBeforeUnmount(() => {
  if (revealHighlightTimer) clearTimeout(revealHighlightTimer)
})
</script>

<style scoped>
.property-editor {
  container-type: inline-size;
  min-width: 0;
  padding: 0;
  font-family: var(--oc-font-sans);
  font-size: var(--oc-text-base);
  line-height: 1.4;
}

/* 三层行共用的容器：只有一个均匀间距（与树的节点空隙同档），层级不进 DOM 结构。 */
.property-editor__rows {
  display: grid;
  gap: var(--oc-space-2xs);
  min-width: 0;
}

/*
 * 对象栏、分类栏、属性行是同级行：几何一致，只有起始缩进不同，
 * 缩进步进取自 --oc-indent-step（与树、数据表共用）。
 */
.property-editor__source-header,
.property-editor__category-header,
.property-editor__row {
  --property-indent: 0;
  box-sizing: border-box;
  min-height: var(--oc-property-row-height);
  padding-block: 0;
  padding-inline: var(--oc-space-xs);
  padding-inline-start: calc(var(--oc-space-xs) + var(--property-indent) * var(--oc-indent-step));
  border-radius: var(--oc-radius-control);
  transition: background-color var(--oc-duration-quick) var(--oc-ease);
}

.property-editor__source-header,
.property-editor__category-header {
  display: flex;
  align-items: center;
  width: 100%;
  min-width: 0;
}

.property-editor__source-header {
  color: var(--oc-fg-default);
  font-weight: 600;
}

.property-editor__category-header {
  color: var(--oc-fg-muted);
}

.property-editor__category-header:hover,
.property-editor__category-header:focus-within {
  background-image: var(--oc-overlay-hover);
}

.property-editor__icon-slot {
  display: inline-flex;
  flex: 0 0 var(--oc-icon-size-md);
  width: var(--oc-icon-size-md);
  align-items: center;
  justify-content: center;
  margin-right: var(--oc-space-xs);
}

.property-editor__source-title,
.property-editor__category-title {
  min-width: 0;
  flex: 1 1 auto;
}

.property-editor__category-title {
  font-size: var(--oc-text-sm);
}

.property-editor__category-actions {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  opacity: 0;
  transition: opacity var(--oc-duration-quick) var(--oc-ease);
}

.property-editor__category-header:hover .property-editor__category-actions,
.property-editor__category-header:focus-within .property-editor__category-actions {
  opacity: 1;
}

.property-editor__row {
  display: grid;
  grid-template-columns: minmax(76px, 88px) minmax(0, 1fr);
  align-items: start;
  gap: var(--oc-space-sm);
  width: 100%;
  min-width: 0;
}

/* 列表每项都带操作按钮，留在值列里输入框会被挤没，所以独占一整行。 */
.property-editor__row.is-stacked {
  grid-template-columns: minmax(0, 1fr);
  gap: var(--oc-space-2xs);
}

.property-editor__row.is-stacked .property-editor__value {
  grid-template-columns: minmax(0, 1fr);
}

.property-editor__row.is-stacked .property-editor__tail {
  justify-self: end;
}

/* 行的悬浮高光不再出现：行内本身就是输入控件，靠控件的焦点外观区分即可。 */
.property-editor__row:focus-within {
  background-image: var(--oc-overlay-hover);
}

.property-editor__row.is-revealed {
  background-color: var(--oc-bg-selected);
  box-shadow: inset 2px 0 0 var(--oc-fg-accent);
}

.property-editor__row-label {
  display: inline-flex;
  align-items: center;
  gap: var(--oc-space-xs);
  min-width: 0;
  min-height: var(--oc-property-row-height);
  overflow: hidden;
  color: var(--oc-fg-muted);
  font-size: var(--oc-text-sm);
}

/* 子编辑器占满整行高度，不再靠上下外边距留白。 */
.entry-control {
  margin: 0;
  width: 100%;
  min-width: 0;
}

.property-editor__value {
  display: grid;
  grid-template-columns: minmax(0, 1fr) var(--property-action-column, auto);
  align-items: center;
  gap: var(--oc-space-2xs);
  min-width: 0;
}

.property-editor__readonly-value {
  display: flex;
  align-items: center;
  min-width: 0;
  min-height: var(--oc-property-row-height);
  white-space: pre-line;
  overflow-wrap: anywhere;
  color: var(--oc-fg-default);
}

.property-editor__tail {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: var(--oc-space-2xs);
}

.property-editor__tail-badge { display: inline-flex; align-items: center; }

@media (hover: none) {
  .property-editor__category-actions {
    opacity: 1;
  }
}

@container (max-width: 240px) {
  .property-editor__row {
    grid-template-columns: minmax(0, 1fr);
    gap: var(--oc-space-2xs);
  }
}
</style>
