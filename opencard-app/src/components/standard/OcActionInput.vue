<!-- 操作条里的文本框：live 边输入边回报；否则回车或失焦提交，Esc 还原。输入法组字期间不回报。 -->
<template>
  <OcFieldInput
    ref="fieldRef"
    class="oc-action-input"
    :type="item.live ? 'search' : 'text'"
    :size="size"
    :style="fieldStyle"
    :value="draft ?? item.value"
    :placeholder="item.placeholder"
    :aria-label="item.title"
    :data-tooltip="item.placeholder ? null : item.title"
    autocomplete="off"
    spellcheck="false"
    @focus="handleFocus"
    @input="handleInput"
    @compositionend="handleInput"
    @keydown="handleKeydown"
    @blur="handleBlur"
  />
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import OcFieldInput from '../base/OcFieldInput.vue'
import type { ActionButtonSize, OcActionInput } from '../../shared/ui/action/action.types'

defineOptions({ name: 'OcActionInput' })

const props = withDefaults(defineProps<{ item: OcActionInput, size?: ActionButtonSize }>(), { size: 'sm' })
const emit = defineEmits<{ change: [value: string], blur: [] }>()

/** 与 OcButton 同一条高度规则：固定高度，字号或字体再大也不撑开所在的条。 */
const fieldStyle = computed(() => ({
  width: `${props.item.width}ch`,
  height: `var(--oc-control-height, var(--oc-size-${props.size}))`,
  minHeight: 0,
}))
const fieldRef = ref<InstanceType<typeof OcFieldInput> | null>(null)
/** 没提交的输入；null 时显示外部的值。 */
const draft = ref<string | null>(null)

onMounted(() => { if (props.item.autofocus) void nextTick(() => focusWhenVisible(10)) })

/** 弹层定位好之前是隐藏的，聚焦会被浏览器忽略：隔一帧再试。 */
function focusWhenVisible(frames: number): void {
  const field = fieldRef.value
  field?.focus()
  if (field && document.activeElement !== field.$el && frames > 0) requestAnimationFrame(() => focusWhenVisible(frames - 1))
}

function handleFocus(): void {
  if (!props.item.live) fieldRef.value?.select()
}

function handleInput(event: Event): void {
  draft.value = (event.target as HTMLInputElement).value
  if (props.item.live && !(event as InputEvent).isComposing) commit()
}

function commit(): void {
  const value = draft.value
  draft.value = null
  if (value !== null && value !== props.item.value) emit('change', value)
}

function handleKeydown(event: KeyboardEvent): void {
  if (event.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return
  event.preventDefault()
  event.stopPropagation()
  if (event.key === 'Escape') draft.value = props.item.live ? '' : null
  if (props.item.live) commit()
  if (event.key === 'Escape' || !props.item.live) fieldRef.value?.blur()
}

function handleBlur(): void {
  commit()
  emit('blur')
}
</script>

<style scoped>
.oc-action-input {
  --oc-field-content-padding: 0 var(--oc-space-xs);
}

.oc-action-input[type='text'] {
  text-align: center;
}
</style>
