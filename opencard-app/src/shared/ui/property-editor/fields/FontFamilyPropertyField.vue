<!-- 字体属性字段：按项目和资源包列出字体，名称用字体自己的字形显示。 -->
<template>
  <PickerField ref="picker" :name="definition.title" :readonly="definition.isReadonly" :value="current" :label="label"
    :visual="visual" :sources="sources" :label-style="labelStyle" :manage="manage"
    :placeholder="definition.placeholder ?? tr('propertyEditor.fontFamily.placeholder', '默认字体')"
    :empty-text="tr('propertyEditor.fontFamily.empty', '没有可用的字体')"
    :clear-label="tr('propertyEditor.fontFamily.clearSelection', '清除已选字体')"
    @update:value="emit('update:value', $event)" />
</template>

<script setup lang="ts">
import { computed, getCurrentInstance, ref } from 'vue'
import type { OcVisual } from '../../visual/visual.types'
import type { PropertyEditorFieldDefinition, PropertyFieldCapabilities } from '../propertyEditor.types'
import PickerField from './PickerField.vue'
import { createPickerSource } from './pickerSource'

type Definition = Extract<PropertyEditorFieldDefinition, { fieldType: 'fontFamily' }>

const props = defineProps<{
  definition: Definition
  /** 字体引用（`font:<key>`、`<coord>#font:<key>`）或系统字体名。 */
  value: unknown
  capabilities?: PropertyFieldCapabilities
}>()
const emit = defineEmits<{ 'update:value': [value: string] }>()

const translate = getCurrentInstance()?.appContext.config.globalProperties.$t as ((key: string) => string) | undefined
const tr = (key: string, fallback: string): string => translate?.(key) ?? fallback
const picker = ref<InstanceType<typeof PickerField> | null>(null)
defineExpose({ activate: () => picker.value?.activate() })

const current = computed(() => (props.value == null ? '' : String(props.value)).trim())
const scopes = computed(() => props.capabilities?.fonts ?? [])
const matched = computed(() => scopes.value.flatMap(scope => scope.entries).find(entry => entry.value === current.value))
const label = computed(() => matched.value?.label ?? current.value)
const labelStyle = computed(() => current.value ? { fontFamily: matched.value?.cssFamily ?? current.value } : undefined)
const visual: OcVisual = { type: 'icon', icon: 'mdiFormatFont', iconTone: 'muted' }
const sources = [createPickerSource(() => scopes.value.map(scope => ({
  key: scope.key,
  label: scope.label,
  icon: scope.packageKey ? 'mdiPackageVariantClosed' : 'mdiFolder',
  children: scope.entries.map(entry => ({
    value: entry.value,
    label: entry.label,
    labelFont: entry.cssFamily ?? entry.value,
    searchText: entry.key,
    visual: { type: 'icon', icon: 'mdiFormatFont' },
    ...(entry.detail ? { tail: entry.detail } : {}),
  })),
})))]
const manage = computed(() => {
  const run = props.capabilities?.manage?.fonts
  return run && { key: 'manage', icon: 'mdiOpenInNew' as const, title: tr('propertyEditor.manageFonts', '管理字体…'), run }
})
</script>
