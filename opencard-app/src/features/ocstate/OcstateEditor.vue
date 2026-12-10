<!-- 牌桌状态（.ocstate）编辑器：画布按毫米绘制整张桌子；右上结构树列出所有 entity，右下面板改选中者的面、旋转和槽位内容。 -->
<template>
  <ProjectResourceWorkbench layout-key="ocstate"
    :inspector-title="t('ocstateEditor.structure')" :footer-title="t('ocstateEditor.properties')">
    <div
      ref="viewportRef"
      class="ocstate-editor"
      :class="{ 'is-panning': isPanning }"
      tabindex="0"
      :aria-label="t('ocstateEditor.viewport', { name: fileName })"
      @pointerdown="handlePointerDown"
      @pointermove="pan.onPointerMove"
      @pointerup="handlePointerUp"
      @pointercancel="pan.stopPanning"
      @dblclick="resetView"
      @wheel.prevent="handleWheel"
      @keydown="handleKeydown"
    >
      <div v-if="scene?.root" class="ocstate-editor__world" :style="worldStyle">
        <OcstateNodeView :node="scene.root" :selected="selected" :resolve-image="resolveImage" />
      </div>
      <div v-else class="ocstate-editor__empty">
        <OcText tone="muted" size="xl">{{ emptyText }}</OcText>
      </div>
      <OcOverlayToolbar
        v-if="scene?.root"
        class="ocstate-editor__controls"
        :label="t('ocstateEditor.controls')"
        :items="toolbarItems"
        @select="handleToolbarSelect"
        @pointerdown.stop
        @dblclick.stop
      />
    </div>
    <template #inspector>
      <OcTree
        v-if="tree.rootKeys.length"
        fill
        tab-navigation="none"
        :data="tree"
        :selected-keys="selected ? [selected] : []"
        :expanded-keys="expandedKeys"
        selection-expansion-mode="expand"
        scroll-to-selection
        @selection-change="handleTreeSelection"
        @expansion-change="handleTreeExpansion"
        @expansion-sync="expandedKeys = $event.expandedKeys"
      />
    </template>
    <template #footer>
      <PropertyEditor
        v-if="propertyInput"
        :inputs="[propertyInput]"
        :categories="categories"
        sort-mode="category"
        disallow-raw-string-editor
        :field-warnings="fieldWarnings"
        @update-property="updateProperty"
      />
      <div v-else class="ocstate-editor__hint">
        <OcText tone="muted">{{ t('ocstateEditor.selectHint') }}</OcText>
      </div>
    </template>
  </ProjectResourceWorkbench>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { convertFileSrc } from '@tauri-apps/api/core'
import type { EditorEmits, EditorProps } from '../editor-runtime/editorProtocol'
import type { EditorIssue, EditorIssueSnapshot } from '../editor-runtime/model/editorIssue'
import type { EditorPresentation } from '../../shared/ui/editorPresentation.types'
import type { OcNodeExpansionEvent, OcNodeSelectionEvent } from '../../shared/ui/node/node.types'
import type { PropertyEditorCategoryDefinition, PropertyEditorMutation } from '../../shared/ui/property-editor/propertyEditor.types'
import { getPathBasename, getPathDirectory, resolveRelativePath } from '../../shared/model/filePath'
import { SCREEN_PIXELS_PER_MM, VIEWPORT_ZOOM_STEP, handleViewportKey } from '../../shared/ui/viewport/viewportNavigation'
import { useFittedViewport } from '../../shared/ui/viewport/useFittedViewport'
import { usePointerPan } from '../../shared/ui/viewport/usePointerPan'
import { normalizeOcstate, ownEntry, readOcstate } from '../../entities/ocstate/ocstate'
import { buildOcstateScene } from '../../entities/ocstate/ocstateScene'
import { useProjectStore } from '../workspace/store/projectStore'
import OcText from '../../components/base/OcText.vue'
import OcTree from '../../components/standard/OcTree.vue'
import OcOverlayToolbar from '../../components/standard/OcOverlayToolbar.vue'
import { createViewportToolbarItems } from '../../components/standard/overlayToolbarItems'
import ProjectResourceWorkbench from '../../components/editors/ProjectResourceWorkbench.vue'
import PropertyEditor from '../../shared/ui/property-editor/PropertyEditor.vue'
import OcstateNodeView from './OcstateNodeView.vue'
import { OCSTATE_INPUT_KEY, applyOcstateField, createOcstateEntityInput } from './ocstateProperties'
import { OFF_TABLE_KEY, buildOcstateTree } from './ocstateTree'

const ISSUE_SCOPE = 'ocstate'
const VIEWPORT_PADDING = 32
const MIN_SCALE = 0.05
const MAX_SCALE = 40
/** 按下到松开移动不超过这么多像素算点击，否则算拖动画布。 */
const CLICK_SLOP = 4

const props = defineProps<EditorProps>()
const emit = defineEmits<EditorEmits>()
const { t } = useI18n()
const { resolveAssetSrc } = useProjectStore()

const editorState = computed(() => props.session.state)
const fileName = computed(() => getPathBasename(editorState.value.path ?? editorState.value.name))
const read = computed(() => readOcstate(editorState.value.draftContent ?? ''))
const scene = computed(() => (read.value.ok ? buildOcstateScene(read.value.document) : null))

const emptyText = computed(() => {
  if (read.value.ok) return t('ocstateEditor.empty')
  const error = read.value.error
  if (error.code === 'invalid-json') return t('ocstateEditor.invalidJson', { message: error.message })
  if (error.code === 'invalid-name') return t('ocstateEditor.invalidName', { names: error.names.join(', ') })
  return t('ocstateEditor.invalidDocument')
})

/** 图片路径相对文档所在文件夹。 */
function resolveImage(image: string): string {
  const path = editorState.value.path
  if (!path) return ''
  const target = resolveRelativePath(getPathDirectory(path), image)
  return editorState.value.resourceKind === 'workspace' ? resolveAssetSrc(target) : convertFileSrc(target)
}

const issueSnapshot = computed<EditorIssueSnapshot>(() => {
  const issues: EditorIssue[] = read.value.ok
    ? (scene.value?.issues ?? []).map((issue, index) => ({
      id: `ocstate:${index}`,
      type: `ocstate.${issue.code}`,
      severity: 'warning' as const,
      locationText: issue.entity ?? fileName.value,
      description: t(`ocstateEditor.issues.${issue.code}`, { name: issue.name ?? '' }),
    }))
    : [{ id: 'ocstate:read', type: `ocstate.${read.value.error.code}`, severity: 'error' as const,
      locationText: fileName.value, description: emptyText.value }]
  return { scopeKey: ISSUE_SCOPE, scopeOrder: [ISSUE_SCOPE], issues }
})
watch(issueSnapshot, (snapshot) => emit('issue-snapshot', snapshot), { immediate: true })

// ---- 选中与属性 ----
const selected = ref<string | null>(null)
const fieldWarnings = ref(new Map<string, string>())
const categories = computed(() => new Map<string, PropertyEditorCategoryDefinition>([
  ['entity', { title: t('ocstateEditor.categories.entity'), icon: 'mdiCardsOutline' }],
  ['slots', { title: t('ocstateEditor.categories.slots'), icon: 'mdiSelection' }],
]))
const propertyInput = computed(() => (read.value.ok && selected.value
  ? createOcstateEntityInput(read.value.document, selected.value, t)
  : null))
watch(propertyInput, (input) => { if (!input) selected.value = null })
watch(selected, () => { fieldWarnings.value = new Map() })

// ---- 结构树 ----
const tree = computed(() => (read.value.ok
  ? buildOcstateTree(read.value.document, scene.value?.root?.id, {
    offTable: t('ocstateEditor.offTable'),
    slotHidden: t('ocstateEditor.slotHidden'),
  }, resolveImage)
  : { rootKeys: [], items: new Map(), children: new Map() }))
const expandedKeys = ref<string[]>([])
// 第一次打开时展开桌面第一层和"不在桌上"
watch(tree, (current, previous) => {
  if (previous?.rootKeys.length || !current.rootKeys.length) return
  const root = current.rootKeys[0]
  expandedKeys.value = [root, ...(current.children.get(root) ?? []), OFF_TABLE_KEY]
}, { immediate: true })

/** 点 entity 选中它；点槽位选中装着它的 entity；点"不在桌上"分组不变。 */
function handleTreeSelection({ triggerKey }: OcNodeSelectionEvent): void {
  if (triggerKey === OFF_TABLE_KEY) return
  selected.value = triggerKey.split('/')[0]
}

function handleTreeExpansion({ key, expanded }: OcNodeExpansionEvent): void {
  const next = new Set(expandedKeys.value)
  if (expanded) next.add(key)
  else next.delete(key)
  expandedKeys.value = [...next]
}

function updateProperty({ key, fieldKey, value }: PropertyEditorMutation): void {
  const id = selected.value
  if (key !== OCSTATE_INPUT_KEY || !id) return
  const parsed: unknown = JSON.parse(editorState.value.draftContent ?? '')
  const current = normalizeOcstate(parsed)
  if (!current.ok) return
  const before = JSON.stringify(parsed)
  const result = applyOcstateField(current.document, id, fieldKey, value)
  const warnings = new Map(fieldWarnings.value)
  const identity = `${OCSTATE_INPUT_KEY}\u0000${fieldKey}`
  if (!result.ok) {
    warnings.set(identity, t(`ocstateEditor.errors.${result.error}`, { name: result.name ?? '' }))
    fieldWarnings.value = warnings
    return
  }
  warnings.delete(identity)
  fieldWarnings.value = warnings
  // 没有实际变化（比如新加了一行还没选）就不写，免得重排格式、多一步撤销
  if (JSON.stringify(parsed) === before) return
  props.session.updateContent(`${JSON.stringify(parsed, null, 2)}\n`, fieldKey === 'rotation'
    ? { mode: 'debounced', merge: { family: 'ocstate.rotation', target: id }, label: t('ocstateEditor.fields.rotation') }
    : { mode: 'immediate', label: fieldKey })
}

// ---- 画布 ----
const viewportRef = ref<HTMLElement | null>(null)
const viewportWidth = ref(0)
const viewportHeight = ref(0)
const view = useFittedViewport({
  viewportWidth: () => viewportWidth.value,
  viewportHeight: () => viewportHeight.value,
  contentWidth: () => scene.value?.root?.w ?? 0,
  contentHeight: () => scene.value?.root?.h ?? 0,
  padding: VIEWPORT_PADDING,
  minScale: MIN_SCALE,
  maxScale: MAX_SCALE,
})
const { contentTransform, renderedScale, resetView, moveBy, zoomBy, stopZoomAnimation } = view
const pan = usePointerPan(viewportRef, { panBy: moveBy, canStart: () => Boolean(scene.value?.root), onStart: stopZoomAnimation })
const isPanning = pan.isPanning
/** `--ocstate-zoom` 让数字角标和选中框在屏幕上保持固定大小。 */
const worldStyle = computed(() => ({ transform: contentTransform.value, '--ocstate-zoom': String(renderedScale.value) }))

let pointerDown: { x: number; y: number } | null = null
function handlePointerDown(event: PointerEvent): void {
  pointerDown = { x: event.clientX, y: event.clientY }
  pan.onPointerDown(event)
}
/** 没怎么移动就松开算点击：选中指针下最上层的 entity，点空白处取消选中。 */
function handlePointerUp(event: PointerEvent): void {
  pan.stopPanning(event)
  if (!pointerDown || Math.hypot(event.clientX - pointerDown.x, event.clientY - pointerDown.y) > CLICK_SLOP) return
  pointerDown = null
  const hit = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-entity]')
  const id = hit && viewportRef.value?.contains(hit) ? hit.dataset.entity ?? null : null
  selected.value = id && read.value.ok && ownEntry(read.value.document.entities, id) ? id : null
}

/** 100% 是实物大小：1 毫米画成屏幕上的 1 毫米。 */
const physicalScale = computed(() => renderedScale.value / SCREEN_PIXELS_PER_MM)
const toolbarItems = computed(() => createViewportToolbarItems(`${Math.round(physicalScale.value * 100)}%`, {
  zoomOut: t('cardDesigner.shortcuts.zoomOut'),
  fit: t('cardDesigner.shortcuts.fitViewport'),
  zoomIn: t('cardDesigner.shortcuts.zoomIn'),
}))

function handleToolbarSelect({ key }: { key: string }): void {
  if (key === 'viewport.zoom-out') zoomBy(1 / VIEWPORT_ZOOM_STEP)
  else if (key === 'viewport.fit') resetView()
  else if (key === 'viewport.zoom-in') zoomBy(VIEWPORT_ZOOM_STEP)
}

function handleWheel(event: WheelEvent): void {
  const viewport = viewportRef.value
  if (!viewport || !scene.value?.root) return
  const rect = viewport.getBoundingClientRect()
  view.zoomByWheel(event, event.clientX - rect.left, event.clientY - rect.top)
}

function handleKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && selected.value) {
    event.preventDefault()
    selected.value = null
    return
  }
  if (scene.value?.root) handleViewportKey(event, { zoomBy, reset: resetView, panBy: moveBy })
}

let resizeObserver: ResizeObserver | null = null
onMounted(() => {
  const viewport = viewportRef.value
  if (!viewport) return
  viewportWidth.value = viewport.clientWidth
  viewportHeight.value = viewport.clientHeight
  resizeObserver = new ResizeObserver(([entry]) => {
    if (!entry) return
    viewportWidth.value = entry.contentRect.width
    viewportHeight.value = entry.contentRect.height
  })
  resizeObserver.observe(viewport)
})
onBeforeUnmount(() => resizeObserver?.disconnect())

const presentation = computed<EditorPresentation>(() => ({ title: fileName.value, description: '', icon: 'mdiViewDashboard' }))
defineExpose({ resetView, presentation })
</script>

<style scoped>
.ocstate-editor {
  position: relative;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  outline: none;
  cursor: grab;
  user-select: none;
  touch-action: none;
}

.ocstate-editor:focus-visible {
  box-shadow: inset var(--oc-focus-ring);
}

.ocstate-editor.is-panning {
  cursor: grabbing;
}

.ocstate-editor__world {
  position: absolute;
  top: 0;
  left: 0;
  transform-origin: 0 0;
}

.ocstate-editor__empty {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--oc-space-lg);
  text-align: center;
}

.ocstate-editor__hint {
  padding: var(--oc-space-md);
}

.ocstate-editor__controls {
  position: absolute;
  left: 50%;
  bottom: var(--oc-space-xs);
  transform: translateX(-50%);
}
</style>
