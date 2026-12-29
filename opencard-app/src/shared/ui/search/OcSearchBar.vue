<!-- 编辑器顶部的搜索框：展开时把下面的内容往下推。打字就搜，也可以从候选里选几项变成标签。 -->
<template>
  <div class="oc-search-bar" :class="{ 'is-open': open }" :inert="!open">
    <div class="oc-search-bar__clip">
      <div class="oc-search-bar__body" role="search">
        <OcIcon name="mdiMagnify" tone="muted" />
        <OcFieldFrame class="oc-search-bar__field" wrap>
          <OcToken v-for="option in tokens" :key="option.key" :text="option.label" :icon="option.icon"
            :remove-text="t('propertyEditor.tokens.remove')" @remove="remove(option.key)" />
          <OcFieldInput ref="fieldRef" class="oc-search-bar__input" variant="plain" type="text" :value="text"
            :placeholder="tokens.length ? undefined : t('app.search.placeholder')" :aria-label="t('app.search.title')"
            autocomplete="off" spellcheck="false" role="combobox" aria-autocomplete="list" :aria-expanded="list.open.value"
            :aria-controls="list.id" :aria-activedescendant="list.activeDescendantId.value"
            @input="handleInput" @compositionend="handleInput" @keydown="handleKeydown" @blur="list.close" />
        </OcFieldFrame>
        <OcText class="oc-search-bar__status" size="sm" tone="muted" role="status">
          {{ text.trim() || tokens.length ? status : '' }}
        </OcText>
      </div>
    </div>
    <OcCompletionPopup :list="list" @select="pick" />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import OcFieldFrame from '../../../components/base/OcFieldFrame.vue'
import OcFieldInput from '../../../components/base/OcFieldInput.vue'
import OcIcon from '../../../components/base/OcIcon.vue'
import OcText from '../../../components/base/OcText.vue'
import OcCompletionPopup from '../../../components/standard/OcCompletionPopup.vue'
import OcToken from '../../../components/standard/OcToken.vue'
import { createFilterMatcher } from '../node/nodeFilter'
import { useCompletionList } from '../useCompletionList'
import type { SearchOption } from './useSearchBar'

defineOptions({ name: 'OcSearchBar' })

/** 每一类最多列这么多，免得几百张卡牌把块和属性挤到看不见；再多打几个字就能找到。 */
const OPTIONS_PER_KIND = 6

const props = defineProps<{
  options: readonly SearchOption[]
  /** 找到了多少。 */
  status: string
}>()
const { t } = useI18n()
const open = defineModel<boolean>('open', { required: true })
const text = defineModel<string>('text', { required: true })
const picked = defineModel<string[]>('picked', { required: true })
const fieldRef = ref<InstanceType<typeof OcFieldInput> | null>(null)

const tokens = computed(() => picked.value.flatMap(key => props.options.find(option => option.key === key) ?? []))
const list = useCompletionList(() => {
  const matches = createFilterMatcher(text.value)
  const counts = new Map<string, number>()
  return !matches ? [] : props.options.filter(({ key, label, detail }) => {
    if (picked.value.includes(key) || !matches(label)) return false
    const count = (counts.get(detail) ?? 0) + 1
    counts.set(detail, count)
    return count <= OPTIONS_PER_KIND
  })
}, () => fieldRef.value?.$el ?? null)

watch(open, async (opened) => {
  await nextTick()
  if (opened) { fieldRef.value?.focus(); fieldRef.value?.select() }
  else fieldRef.value?.blur()
})

/** 用方向键挑过候选，回车才算选它；只是打完字习惯按回车时不要乱选。 */
let browsed = false

/** 输入法组字期间不搜，选定了字再一起搜。 */
function handleInput(event: Event): void {
  if ((event as InputEvent).isComposing) return
  text.value = (event.target as HTMLInputElement).value
  browsed = false
  void nextTick(list.show)
}

function pick(key: string): void {
  picked.value = [...picked.value, key]
  text.value = ''
  list.close()
}

function remove(key: string): void {
  picked.value = picked.value.filter(other => other !== key)
  fieldRef.value?.focus()
}

function handleKeydown(event: KeyboardEvent): void {
  // 组字期间的键归输入法；WebKit 里 isComposing 可能已经是 false，只剩 keyCode 229
  if (event.isComposing || event.keyCode === 229) return
  if (list.handleKeydown(event)) { browsed = true; return }
  const active = list.open.value ? list.activeKey.value : null
  const last = tokens.value[tokens.value.length - 1]
  if (active && ((event.key === 'Tab' && !event.shiftKey) || (event.key === 'Enter' && browsed))) pick(active)
  else if (event.key === 'Enter') list.close()
  else if (event.key === 'Backspace' && !text.value && last) remove(last.key)
  else if (event.key === 'Escape') { event.stopPropagation(); open.value = false }
  else return
  event.preventDefault()
}
</script>

<style scoped>
.oc-search-bar {
  flex: 0 0 auto;
  display: grid;
  grid-template-rows: 0fr;
  transition: grid-template-rows var(--oc-duration-layout) var(--oc-ease);
}

.oc-search-bar.is-open {
  grid-template-rows: 1fr;
}

/* clip 而不是 hidden：展开途中聚焦时不会被滚动顶歪。内容贴着底边，和表格一起往下滑。 */
.oc-search-bar__clip {
  display: grid;
  align-content: end;
  min-height: 0;
  overflow: clip;
}

.oc-search-bar__body {
  display: flex;
  align-items: center;
  gap: var(--oc-space-xs);
  padding: var(--oc-space-xs);
  border-bottom: var(--oc-border-width) solid var(--oc-border-muted);
  background: var(--oc-bg-base);
}

/* 标签放不下就换行，框跟着长高 */
.oc-search-bar__field {
  flex: 0 1 28rem;
  height: auto;
  min-height: var(--oc-size-md);
  padding: 0 var(--oc-space-2xs);
}

.oc-search-bar__input {
  --oc-field-content-padding: 0 var(--oc-space-2xs);
}

.oc-search-bar__status {
  margin-inline-start: auto;
  white-space: nowrap;
}

@media (prefers-reduced-motion: reduce) {
  .oc-search-bar {
    transition: none;
  }
}
</style>
