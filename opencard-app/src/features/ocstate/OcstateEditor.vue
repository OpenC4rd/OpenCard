<!-- 牌桌状态（.ocstate）编辑器：左侧物体库，中间画布，右侧结构树和选中物的属性。 -->
<template>
  <ProjectResourceWorkbench layout-key="ocstate" filterable :leading-title="t('ocstateEditor.library.title')"
    :inspector-title="t('ocstateEditor.structure')" :footer-title="t('ocstateEditor.properties')">
    <template v-if="state.inProject.value" #leading="{ filter, clearFilter }">
      <OcstateLibrary :library="library" :filter="filter" :placeholder="t('ocstateEditor.library.empty')" @clear-filter="clearFilter"
        @action="sources.run($event.actionKey as SourceCommand, inLibrary([$event.key]))" />
    </template>
    <OcstateCanvas ref="canvasRef" :state="state" :actions="actions" :pieces-of="piecesOf"
      :label="t('ocstateEditor.viewport', { name: fileName })" :empty-text="emptyText" />
    <template #inspector="{ filter, clearFilter }">
      <OcTree
        v-if="tree.rootKeys.length"
        fill
        tab-navigation="none"
        selection-mode="multiple"
        :data="tree"
        :selected-keys="selected"
        :expanded-keys="expandedKeys"
        :filter="filter"
        :drop-rule="planMove"
        selection-expansion-mode="expand"
        scroll-to-selection
        @clear-filter="clearFilter"
        @selection-change="handleTreeSelection"
        @expansion-change="handleTreeExpansion"
        @expansion-sync="expandedKeys = $event.expandedKeys"
        @move="handleTreeMove"
        @action="actions.run($event.actionKey as OcstateCommand, actions.targets($event.key))"
      />
    </template>
    <template #footer>
      <PropertyEditor
        v-if="propertyInput"
        :inputs="[propertyInput]"
        :categories="categories"
        sort-mode="category"
        disallow-raw-string-editor
        :field-warnings="warnings"
        @update-property="updateProperty"
      />
      <div v-else class="ocstate-editor__hint">
        <OcText tone="muted">
          {{ selected.length ? t('ocstateEditor.manySelected', { count: selected.length }) : t('ocstateEditor.selectHint') }}
        </OcText>
      </div>
    </template>
  </ProjectResourceWorkbench>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { EditorEmits } from '../editor-runtime/editorProtocol'
import type { EditorIssue, EditorIssueSnapshot } from '../editor-runtime/model/editorIssue'
import type { EditorPresentation } from '../../shared/ui/editorPresentation.types'
import type { OcActionDefinition } from '../../shared/ui/action/action.types'
import type {
  OcNodeCollection, OcNodeExpansionEvent, OcNodeKey, OcNodeMoveEvent, OcNodeSelectionEvent,
} from '../../shared/ui/node/node.types'
import type { PropertyEditorCategoryDefinition, PropertyEditorMutation } from '../../shared/ui/property-editor/propertyEditor.types'
import { ownEntry } from '../../entities/ocstate/ocstate'
import { getPathBasename } from '../../shared/model/filePath'
import OcText from '../../components/base/OcText.vue'
import OcTree from '../../components/standard/OcTree.vue'
import ProjectResourceWorkbench from '../../components/editors/ProjectResourceWorkbench.vue'
import PropertyEditor from '../../shared/ui/property-editor/PropertyEditor.vue'
import OcstateCanvas from './OcstateCanvas.vue'
import OcstateLibrary from './OcstateLibrary.vue'
import type { OcstateCommand } from './ocstateCommands'
import { buildObjectLibrary, objectsForKeys, piecesForKeys } from './ocstateLibrary'
import { OCSTATE_INPUT_KEY, createOcstateEntityInput, fieldOps } from './ocstateProperties'
import { OFF_TABLE_KEY, buildOcstateTree, emptyTableText, planTreeDrop } from './ocstateTree'
import type { ObjectFile } from './useObjectFiles'
import { useObjectSources, type OcstateEditorProps, type SourceCommand } from './useObjectSources'
import { useOcstateActions } from './useOcstateActions'
import { useOcstateDocument } from './useOcstateDocument'

const ISSUE_SCOPE = 'ocstate'

const props = defineProps<OcstateEditorProps>()
const emit = defineEmits<EditorEmits>()
const { t } = useI18n()

const editorState = computed(() => props.session.state)
const fileName = computed(() => getPathBasename(editorState.value.path ?? editorState.value.name))
const state = useOcstateDocument(() => props.session)
const sources = useObjectSources(() => state.projectObjects.value, props)
const actions = useOcstateActions(state, sources)
const { read, document, table } = state
const { selected } = actions

const emptyText = computed(() => emptyTableText(read.value, t))

const issueSnapshot = computed<EditorIssueSnapshot>(() => {
  const found = state.ready.value ? state.scene.value?.issues ?? [] : []
  const issues: EditorIssue[] = read.value.ok
    ? found.map((issue, index) => ({
      id: `ocstate:${index}`,
      type: `ocstate.${issue.code}`,
      severity: 'warning' as const,
      locationText: issue.entity ?? fileName.value,
      description: t(`ocstateEditor.issues.${issue.code}`, { name: state.referenceOf(issue.name) ?? issue.name ?? '' }),
    }))
    : [{ id: 'ocstate:read', type: `ocstate.${read.value.error.code}`, severity: 'error' as const,
      locationText: fileName.value, description: emptyText.value }]
  return { scopeKey: ISSUE_SCOPE, scopeOrder: [ISSUE_SCOPE], issues }
})
watch(issueSnapshot, (snapshot) => emit('issue-snapshot', snapshot), { immediate: true })

// ---- 物体库 ----
const library = computed(() => buildObjectLibrary(state.projectObjects.value, {
  staleAction: sources.staleAction,
  contextActions: key => () => sources.menu(inLibrary([key])),
}))
const inLibrary = (keys: readonly OcNodeKey[]): ObjectFile[] =>
  objectsForKeys(keys, library.value, folder => state.files.value.get(folder))
const piecesOf = (keys: readonly OcNodeKey[]): ObjectFile[] => (state.inProject.value ? piecesForKeys(keys, inLibrary(keys)) : [])

// ---- 属性 ----
const fieldWarnings = ref(new Map<string, string>())
const categories = computed(() => new Map<string, PropertyEditorCategoryDefinition>([
  ['entity', { title: t('ocstateEditor.categories.entity'), icon: 'mdiCardsOutline' }],
  ['slots', { title: t('ocstateEditor.categories.slots'), icon: 'mdiSelection' }],
]))
const replacements = computed(() => new Map(inLibrary(library.value.rootKeys).flatMap(({ reference, name }) =>
  (reference ? [[reference, name] as const] : []))))
const propertyInput = computed(() => (document.value && table.value && selected.value.length === 1
  ? createOcstateEntityInput({
    document: document.value, table: table.value, objectName: state.objectName, replacements: replacements.value, t,
  }, selected.value[0])
  : null))
watch(selected, () => { fieldWarnings.value = new Map() })
const warningKey = (fieldKey: string): string => `${OCSTATE_INPUT_KEY}\u0000${fieldKey}`
/** 选中的那个实物用的物体要是找不到了，或者来源改过，就在"物体"那一行提醒。 */
const warnings = computed(() => {
  const key = selected.value.length === 1 ? ownEntry(document.value?.entities, selected.value[0])?.object : undefined
  const object = state.objectFile(key)
  const note = key !== undefined && !ownEntry(document.value?.objects, key) ? t('ocstateEditor.sources.missing')
    : object && sources.isStale(object) ? t('ocstateEditor.sources.stale') : null
  return note ? new Map(fieldWarnings.value).set(warningKey('object'), note) : fieldWarnings.value
})

function updateProperty({ key, fieldKey, value }: PropertyEditorMutation): void {
  const id = selected.value[0]
  if (key !== OCSTATE_INPUT_KEY || !id || !document.value) return
  if (fieldKey === 'object') return relink(ownEntry(document.value.entities, id)?.object, String(value))
  const ops = fieldOps(document.value, id, fieldKey, value)
  const isNumber = ['rotation', 'x', 'y'].includes(fieldKey)
  const result = 'duplicate' in ops ? { ok: false as const, error: 'duplicate', name: ops.duplicate } : state.commit({
    label: isNumber || fieldKey === 'face' ? t(`ocstateEditor.fields.${fieldKey}`) : fieldKey, ops,
    ...(isNumber && { merge: { family: `ocstate.${fieldKey}`, target: id } }),
  })
  const next = new Map(fieldWarnings.value)
  if (result.ok) next.delete(warningKey(fieldKey))
  else next.set(warningKey(fieldKey), t(`ocstateEditor.errors.${result.error}`, { name: result.name ?? '' }))
  fieldWarnings.value = next
}

/** 找不到的物体换成另一个：改的是引用那一行，用它的实物都跟着换。 */
function relink(key: string | undefined, reference: string): void {
  if (key && reference) state.commit({ label: t('ocstateEditor.commands.relink'), ops: [], references: { [key]: reference } })
}

// ---- 结构树 ----
const tree = computed((): OcNodeCollection => (document.value
  ? buildOcstateTree(document.value, table.value?.root.id, {
    offTable: t('ocstateEditor.offTable'),
    slotHidden: t('ocstateEditor.slotHidden'),
    objectName: state.objectName,
    contextActions: id => () => actions.menu(actions.targets(id)),
  })
  : { rootKeys: [], items: new Map(), children: new Map() }))
const expandedKeys = ref<string[]>([])
// 第一次打开时展开桌面第一层和"不在桌上"
watch(tree, (current, previous) => {
  if (previous?.rootKeys.length || !current.rootKeys.length) return
  const root = current.rootKeys[0]
  expandedKeys.value = [root, ...(current.children.get(root) ?? []), OFF_TABLE_KEY]
}, { immediate: true })

/** 点 entity 选中它；点槽位选中装着它的 entity；点"不在桌上"分组不变。 */
function handleTreeSelection({ triggerKey, selectedKeys }: OcNodeSelectionEvent): void {
  if (triggerKey === OFF_TABLE_KEY) return
  selected.value = [...new Set(selectedKeys.filter(key => key !== OFF_TABLE_KEY).map(key => key.split('/')[0]))]
}

/** 展开一个实物时连它的槽位一起展开，直接看到里面的东西。 */
function handleTreeExpansion({ key, expanded }: OcNodeExpansionEvent): void {
  const slots = tree.value.children.get(key)?.filter(child => child.includes('/')) ?? []
  expandedKeys.value = expanded
    ? [...new Set([...expandedKeys.value, key, ...slots])]
    : expandedKeys.value.filter(other => other !== key)
}

const planMove = (move: OcNodeMoveEvent) => document.value && planTreeDrop(document.value, table.value?.root.id, move, t)
function handleTreeMove(move: OcNodeMoveEvent): void {
  const plan = planMove(move)
  if (plan && 'ops' in plan) actions.edit({ label: plan.label, ops: plan.ops })
}

const canvasRef = ref<InstanceType<typeof OcstateCanvas> | null>(null)
const presentation = computed<EditorPresentation>(() => ({ title: fileName.value, description: '', icon: 'mdiViewDashboard' }))
/** 有牌改过时页头出现一个刷新按钮，一次刷新全部；项目里的牌桌可以直接去试玩。 */
const headerActions = computed((): OcActionDefinition[] => {
  const count = sources.stale.value.length
  const title = t('ocstateEditor.sources.refreshStale', { count })
  return [
    ...(count ? [{ key: 'refresh', icon: 'mdiRefresh', title, badge: count, disabled: props.exportBusy } as const] : []),
    ...(props.playtest && state.inProject.value && editorState.value.path
      ? [{ key: 'play', icon: 'mdiPlayOutline', title: t('ocstateEditor.play.start') } as const] : []),
  ]
})
defineExpose({
  resetView: () => canvasRef.value?.resetView(), presentation, headerActions,
  onHeaderAction: (key: string) => {
    if (key === 'play') props.playtest?.(editorState.value.path!)
    else void sources.refresh(sources.stale.value)
  },
})
</script>

<style scoped>
.ocstate-editor__hint {
  padding: var(--oc-space-md);
}
</style>
