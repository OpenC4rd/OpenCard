<!-- 业务 项目概览：左边一张自己做的牌，隔一会儿换一张；右边是做了多少和推荐捷径。 -->
<template>
  <section class="workbench-start" :aria-label="projectName" :aria-busy="!overview">
    <div v-if="overview" class="workbench-start__body">
      <div class="workbench-start__stage" @pointerenter="paused = true" @pointerleave="paused = false"
        @focusin="paused = true" @focusout="paused = false">
        <button type="button" class="workbench-start__card" :aria-label="card ? nameOf(card) : t('app.start.newCard')"
          :data-tooltip="card ? nameOf(card) : null"
          :style="{ '--tilt-x': `${angle.x}deg`, '--tilt-y': `${angle.y}deg` }"
          @pointermove="tilt" @pointerleave="tiltTo({ x: 0, y: 0 })" @click="openCard">
          <Transition name="workbench-start-turn" mode="out-in">
            <WorkbenchStartCard v-if="card" :key="card.key" class="workbench-start__face" :card="card" />
            <span v-else class="workbench-start__face is-blank"><OcIcon name="mdiPlus" size="lg" /></span>
          </Transition>
        </button>
      </div>
      <div class="workbench-start__side">
        <OcText as="h1" class="workbench-start__name" size="xl" truncate>{{ projectName }}</OcText>
        <OcText tone="muted">{{ summary }}</OcText>
        <OcText as="h2" class="workbench-start__heading" size="sm" tone="muted">{{ t('app.start.shortcuts') }}</OcText>
        <div v-for="(action, index) in overview.actions" :key="action.key" class="workbench-start__shortcut"
          :class="{ 'is-primary': index === 0, 'is-starred': isStarred(action.key) }">
          <OcRow as="button" type="button" class="workbench-start__action"
            :subtitle="action.reason && t(`app.start.reasons.${action.reason}`, { count: action.count ?? 0 })"
            @click="emit('start', action)">
            <template #leading><OcIcon :name="ICONS[action.key]" /></template>
            <template #title>{{ t(`app.start.${action.key}`, { name: startFileName(action.path ?? '') }) }}</template>
          </OcRow>
          <OcButton class="workbench-start__star" size="sm" icon-only :icon="isStarred(action.key) ? 'mdiStar' : 'mdiStarOutline'"
            :aria-label="t(isStarred(action.key) ? 'app.start.unstar' : 'app.start.star')" :aria-pressed="isStarred(action.key)"
            :data-tooltip="t(isStarred(action.key) ? 'app.start.unstar' : 'app.start.star')" @click="toggleShortcut(action.key)" />
        </div>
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
import OcRow from '../../../components/standard/OcRow.vue'
import { prefersReducedMotion } from '../../../shared/ui/foundation/prefersReducedMotion'
import type { IconToken } from '../../../shared/ui/icon/iconRegistry'
import { useAppStateStore } from '../../app-state/store/appStateStore'
import { resolveDictionaryText } from '../../workspace/model/projectDictionary'
import { useProjectStore } from '../../workspace/store/projectStore'
import { startFileName, type StartAction, type StartActionKey, type StartCard, type StartOverview } from '../composables/useWorkbenchStart'
import WorkbenchStartCard from './WorkbenchStartCard.vue'

defineOptions({ name: 'WorkbenchStart' })
const props = defineProps<{
  projectName: string
  /** 还没翻完项目时是 null，先留空。 */
  overview: StartOverview | null
}>()
const emit = defineEmits<{ start: [action: StartAction] }>()
const { t } = useI18n()
const { resolvedDictionary } = useProjectStore()
const { state: appState, toggleShortcut } = useAppStateStore()

const TURN_MS = 5000
/** 鼠标在牌边上时最多倾斜几度。 */
const MAX_TILT = 14
/** 倾斜跟上鼠标的快慢，越小跟得越紧。 */
const TILT_MS = 70
const ICONS: Record<StartActionKey, IconToken> = {
  openCard: 'mdiPencilOutline', newCard: 'mdiPlus', playtest: 'mdiPlayOutline', newTable: 'mdiCheckerboard',
  exportCards: 'mdiExport', importImages: 'mdiImagePlusOutline', market: 'mdiStorefront',
}

const cards = computed(() => props.overview?.cards ?? [])
const card = shallowRef<StartCard>()
const paused = ref(false)
const isStarred = (key: StartActionKey): boolean => appState.value.shortcuts.includes(key)

const nameOf = ({ source, instance }: StartCard): string =>
  (instance ? resolveDictionaryText(instance.name?.trim() || instance.id, resolvedDictionary.value).text : startFileName(source.sourcePath))
const summary = computed(() => {
  const params = { count: cards.value.length, documents: props.overview?.documents ?? 0 }
  return t(!params.count ? 'app.start.empty' : params.documents > 1 ? 'app.start.totalInDocuments' : 'app.start.total', params)
})

function openCard(): void {
  const { source, instance } = card.value ?? {}
  emit('start', source ? { key: 'openCard', path: source.sourcePath, card: instance?.id } : { key: 'newCard' })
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
  width: var(--card-size);
  min-height: calc(var(--card-size) * 1.2);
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

.workbench-start__shortcut {
  position: relative;
  min-width: 0;
}

/* 右边给星星留出位置 */
.workbench-start__action {
  padding-block: var(--oc-space-xs);
  padding-inline-end: calc(var(--oc-size-sm) + var(--oc-space-md));
  gap: var(--oc-space-sm);
}

.is-primary {
  --oc-fg-default: var(--oc-accent-fg);
  --oc-fg-muted: color-mix(in srgb, var(--oc-accent-fg) 80%, transparent);

  margin-bottom: var(--oc-space-xs);
  color: var(--oc-accent-fg);
}

.is-primary .workbench-start__action {
  background-color: var(--oc-bg-accent);
}

.workbench-start__star {
  position: absolute;
  top: 50%;
  right: var(--oc-space-sm);
  opacity: 0;
  transform: translateY(-50%);
}

.workbench-start__shortcut:is(:hover, :focus-within, .is-starred) .workbench-start__star {
  opacity: 1;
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
