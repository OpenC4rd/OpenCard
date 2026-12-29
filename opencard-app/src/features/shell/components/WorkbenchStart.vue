<!-- 业务 项目概览：左边一张自己做的牌，隔一会儿换一张；右边是做了多少、从哪开始和最近打开的文件。 -->
<template>
  <section class="workbench-start" :aria-label="projectName" :aria-busy="!overview">
    <div v-if="overview" class="workbench-start__body">
      <div class="workbench-start__stage" @pointerenter="paused = true" @pointerleave="paused = false"
        @focusin="paused = true" @focusout="paused = false">
        <button type="button" class="workbench-start__card" :aria-label="card ? nameOf(card) : t('sidebar.fileActions.newFile')"
          :style="{ '--tilt-x': `${angle.x}deg`, '--tilt-y': `${angle.y}deg` }"
          @pointermove="tilt" @pointerleave="tiltTo({ x: 0, y: 0 })" @click="openCard">
          <Transition name="workbench-start-turn" mode="out-in">
            <WorkbenchStartCard v-if="card" :key="card.key" class="workbench-start__face" :card="card" />
            <span v-else class="workbench-start__face is-blank"><OcIcon name="mdiPlus" size="lg" /></span>
          </Transition>
        </button>
        <span v-if="caption" :key="caption" class="workbench-start__caption oc-info-text"
          :class="{ 'oc-info-highlight': captionChanged }">{{ caption }}</span>
      </div>
      <div class="workbench-start__side">
        <OcText as="h1" class="workbench-start__name" size="xl" truncate>{{ projectName }}</OcText>
        <div class="workbench-start__counts">
          <span v-for="count in counts" :key="count.icon" role="img" :aria-label="count.label" :data-tooltip="count.label">
            <OcIcon :name="count.icon" />{{ count.value }}
          </span>
        </div>
        <OcText as="h2" class="workbench-start__heading" size="sm" tone="muted">{{ t('app.start.begin') }}</OcText>
        <OcActionButton class="workbench-start__new" appearance="text" :action="newFile"
          @select="emit('create-file', PROJECT_NEW_ENTRY_KINDS[$event.key]!)" />
        <OcRow v-if="overview.latest" as="button" type="button" @click="emit('open-file', overview.latest)">
          <template #leading><OcIcon name="mdiPencilOutline" /></template>
          <template #title>{{ t('app.start.continue', { name: startFileName(overview.latest) }) }}</template>
        </OcRow>
        <template v-if="recent.length">
          <OcText as="h2" class="workbench-start__heading" size="sm" tone="muted">{{ t('app.start.recent') }}</OcText>
          <div v-for="file in recent" :key="file.path" class="workbench-start__recent">
            <OcRow as="button" type="button" :data-tooltip="file.path" @click="emit('open-file', file.path)">
              <template #leading><OcIcon :name="file.icon" :tone="file.tone" /></template>
              <template #title>{{ file.name }}<span class="workbench-start__folder">{{ file.folder }}</span></template>
            </OcRow>
            <OcButton class="workbench-start__forget" size="sm" icon-only icon="mdiClose" :aria-label="t('app.start.forget')"
              :data-tooltip="t('app.start.forget')" @click="emit('forget-file', file.path)" />
          </div>
          <OcButton v-if="!showAll && overview.recent.length > recent.length" class="workbench-start__more" size="sm"
            @click="showAll = true">{{ t('app.start.more') }}</OcButton>
        </template>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import OcButton from '../../../components/base/OcButton.vue'
import OcIcon from '../../../components/base/OcIcon.vue'
import OcText from '../../../components/base/OcText.vue'
import OcActionButton from '../../../components/standard/OcActionButton.vue'
import OcRow from '../../../components/standard/OcRow.vue'
import '../../../shared/ui/infoText.css'
import { prefersReducedMotion } from '../../../shared/ui/foundation/prefersReducedMotion'
import type { OcActionDefinition } from '../../../shared/ui/action/action.types'
import type { IconToken } from '../../../shared/ui/icon/iconRegistry'
import { getPathBasename, getPathDirectory } from '../../../shared/model/filePath'
import { resolveEntryIcon } from '../../workspace/model/fileTypes'
import { resolveDictionaryText } from '../../workspace/model/projectDictionary'
import { useProjectStore } from '../../workspace/store/projectStore'
import { startFileName, type StartCard, type StartOverview } from '../composables/useWorkbenchStart'
import { newFileActions, PROJECT_NEW_ENTRY_KINDS, PROJECT_NEW_FILE_ACTION_KEY, type ProjectNewEntryKind } from '../shellSidebarConfig'
import WorkbenchStartCard from './WorkbenchStartCard.vue'

defineOptions({ name: 'WorkbenchStart' })
const props = defineProps<{
  projectName: string
  /** 还没翻完项目时是 null，先留空。 */
  overview: StartOverview | null
}>()
const emit = defineEmits<{
  'open-card': [path: string, card?: string]
  'open-file': [path: string]
  'create-file': [kind: ProjectNewEntryKind]
  'forget-file': [path: string]
}>()
const { t } = useI18n()
const { resolvedDictionary } = useProjectStore()

const TURN_MS = 5000
/** 鼠标在牌边上时最多倾斜几度。 */
const MAX_TILT = 14
/** 倾斜跟上鼠标的快慢，越小跟得越紧。 */
const TILT_MS = 70
/** 最近先列这么多，其余点「更多」。 */
const RECENT_ROWS = 5

const cards = computed(() => props.overview?.cards ?? [])
const card = shallowRef<StartCard>()
const paused = ref(false)

const nameOf = ({ source, instance }: StartCard): string =>
  (instance ? resolveDictionaryText(instance.name?.trim() || instance.id, resolvedDictionary.value).text : startFileName(source.sourcePath))
const counts = computed(() => [
  { icon: 'mdiCardsOutline', key: 'documents', value: props.overview?.documents ?? 0 },
  { icon: 'mdiViewDashboardEditOutline', key: 'cards', value: cards.value.length },
].map(({ icon, key, value }) => ({ icon: icon as IconToken, value, label: t(`app.start.${key}`, { count: value }) })))

const newFile = computed<OcActionDefinition>(() => ({
  key: PROJECT_NEW_FILE_ACTION_KEY, icon: 'mdiPlus', title: t('sidebar.fileActions.newFile'), children: newFileActions(key => t(key)),
}))
const showAll = ref(false)
const recent = computed(() => (props.overview?.recent ?? []).slice(0, showAll.value ? undefined : RECENT_ROWS).map(path => ({
  path, name: getPathBasename(path), folder: getPathDirectory(path), ...resolveEntryIcon(path, false),
})))

function openCard(): void {
  const { source, instance } = card.value ?? {}
  if (source) emit('open-card', source.sourcePath, instance?.id)
  else emit('create-file', 'opencard')
}

/** 牌朝鼠标的方向倾斜。倾斜的是里面的牌面，按钮不动，鼠标停在边上不会来回抖。 */
const angle = ref({ x: 0, y: 0 })
let goal = { x: 0, y: 0 }
let frame = 0
let frameTime = 0
function tilt(event: PointerEvent): void {
  if (prefersReducedMotion()) return
  const { left, top, width, height } = (event.currentTarget as HTMLElement).getBoundingClientRect()
  const from = (offset: number): number => (Math.min(1, Math.max(0, offset)) - 0.5) * 2 * MAX_TILT
  tiltTo({ x: -from((event.clientY - top) / height), y: from((event.clientX - left) / width) })
}
function tiltTo(next: typeof goal): void {
  goal = next
  if (frame) return
  frameTime = performance.now()
  frame = requestAnimationFrame(follow)
}
/** 每帧靠近一点。不能用 CSS 过渡：鼠标每动一下它就从头来，会停几帧再猛跳。 */
function follow(now: number): void {
  const step = 1 - Math.exp(-Math.max(0, now - frameTime) / TILT_MS)
  frameTime = now
  const { x, y } = angle.value
  const settled = Math.hypot(goal.x - x, goal.y - y) < 0.05
  angle.value = settled ? goal : { x: x + (goal.x - x) * step, y: y + (goal.y - y) * step }
  frame = settled ? 0 : requestAnimationFrame(follow)
}
onBeforeUnmount(() => cancelAnimationFrame(frame))

let timer: ReturnType<typeof setInterval> | undefined
/** 洗好还没露面的；发完了把别的牌重新洗一遍，所以每张都轮得到。 */
let pile: StartCard[] = []
function turn(): void {
  if (!pile.length) {
    pile = cards.value.filter(({ key }) => key !== card.value?.key)
      .map(value => ({ value, order: Math.random() })).sort((a, b) => a.order - b.order).map(({ value }) => value)
  }
  card.value = pile.pop() ?? card.value
}
// 项目里的文件变了：正看着的牌还在就只换成新内容
watch(cards, (next) => {
  clearInterval(timer)
  pile = []
  card.value = next.find(({ key }) => key === card.value?.key)
  if (!card.value) turn()
  timer = setInterval(() => { if (!paused.value && !document.hidden && !prefersReducedMotion()) turn() }, TURN_MS)
}, { immediate: true })
onBeforeUnmount(() => clearInterval(timer))

/** 牌下面写「卡牌名称@文件名」，换了就闪一下，和编辑器卡面旁的文字一样。 */
const caption = computed(() => {
  if (!card.value) return ''
  const file = startFileName(card.value.source.sourcePath)
  return card.value.instance ? `${nameOf(card.value)}@${file}` : file
})
const captionChanged = ref(false)
watch(caption, (_, previous) => { captionChanged.value = Boolean(previous) })
</script>

<style scoped>
.workbench-start {
  container-type: size;
  display: flex;
  width: 100%;
  height: 100%;
  overflow: hidden auto;
}

/* 放得下时居中，放不下时从头滚动，不会裁掉上边。 */
.workbench-start__body {
  --card-size: clamp(7rem, min(32cqw, 60cqh), 26rem);

  box-sizing: border-box;
  display: grid;
  grid-template-columns: auto minmax(0, 22rem);
  gap: clamp(var(--oc-space-lg), 7cqw, 6rem);
  align-items: center;
  justify-content: center;
  width: 100%;
  margin: auto;
  padding: var(--oc-space-lg);
}

/* 横的竖的牌面积一样，占的格子固定，换牌时右边不会跟着挪 */
.workbench-start__stage {
  display: grid;
  place-items: center;
  align-content: center;
  gap: var(--oc-space-md);
  width: var(--card-size);
  min-height: calc(var(--card-size) * 1.2 + var(--oc-size-lg));
}

.workbench-start__caption {
  max-width: 100%;
}

.workbench-start__card {
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  cursor: pointer;
  perspective: 50rem;
}

.workbench-start__card:focus-visible {
  outline: none;
  border-radius: var(--oc-radius-control);
  box-shadow: var(--oc-focus-ring);
}

.workbench-start__face {
  transform: rotateX(var(--tilt-x, 0deg)) rotateY(var(--tilt-y, 0deg));
  will-change: transform;
}

.workbench-start__face.is-blank {
  display: grid;
  place-items: center;
  width: calc(var(--card-size) * 0.85);
  aspect-ratio: 63 / 88;
  box-sizing: border-box;
  border: 1px solid var(--oc-border-strong);
  border-radius: var(--oc-radius-surface);
  background: var(--oc-bg-raised);
  color: var(--oc-fg-subtle);
}

.workbench-start__card:hover .is-blank {
  color: var(--oc-fg-default);
}

.workbench-start__side {
  display: grid;
  min-width: 0;
}

.workbench-start__name,
.workbench-start__heading {
  margin: 0;
  font-weight: var(--font-weight-ui-title);
}

.workbench-start__heading {
  margin-block: var(--oc-space-lg) var(--oc-space-xs);
}

.workbench-start__counts {
  display: flex;
  gap: var(--oc-space-md);
  color: var(--oc-fg-muted);
  font-variant-numeric: tabular-nums;
}

.workbench-start__counts > span {
  display: inline-flex;
  align-items: center;
  gap: var(--oc-space-2xs);
}

/* 菜单按钮排成和下面的行一样 */
.workbench-start__new :deep(> .oc-button) {
  width: 100%;
  min-height: var(--oc-size-md);
  justify-content: flex-start;
  gap: var(--oc-space-xs);
  padding-inline: var(--oc-space-sm);
  font: inherit;
}

.workbench-start__recent {
  position: relative;
  min-width: 0;
}

/* 右边给叉叉留出位置 */
.workbench-start__recent > .oc-row {
  padding-inline-end: calc(var(--oc-size-sm) + var(--oc-space-md));
}

.workbench-start__folder {
  margin-inline-start: var(--oc-space-sm);
  color: var(--oc-fg-subtle);
  font-size: var(--oc-text-sm);
}

.workbench-start__forget {
  position: absolute;
  top: 50%;
  right: var(--oc-space-xs);
  opacity: 0;
  transform: translateY(-50%);
}

.workbench-start__recent:is(:hover, :focus-within) .workbench-start__forget {
  opacity: 1;
}

.workbench-start__more {
  justify-self: start;
}

.workbench-start-turn-enter-active,
.workbench-start-turn-leave-active {
  transition: transform var(--oc-duration) var(--oc-ease);
}

.workbench-start-turn-enter-from {
  transform: rotateY(-90deg);
}

.workbench-start-turn-leave-to {
  transform: rotateY(90deg);
}

/* 窄的时候牌在上面 */
@container (max-width: 34rem) {
  .workbench-start__body {
    --card-size: clamp(7rem, min(50cqw, 36cqh), 26rem);

    grid-template-columns: minmax(0, 22rem);
    justify-items: center;
  }

  .workbench-start__side {
    width: 100%;
  }
}

@media (prefers-reduced-motion: reduce) {
  .workbench-start-turn-enter-active,
  .workbench-start-turn-leave-active {
    transition: none;
  }
}
</style>
