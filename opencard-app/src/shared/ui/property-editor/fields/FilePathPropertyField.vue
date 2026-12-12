<!-- 文件路径属性字段：从项目和资源包里选文件或文件夹。 -->
<template>
  <PickerField ref="picker" :name="definition.title" :readonly="definition.isReadonly" :value="current" :label="label"
    :visual="visual" :sources="sources"
    :placeholder="definition.placeholder ?? tr('propertyEditor.filePath.placeholder', '选择文件...')"
    :empty-text="tr('propertyEditor.filePath.empty', '没有匹配的文件')"
    :clear-label="tr('propertyEditor.filePath.clearSelection', '清除已选文件')"
    @update:value="emit('update:value', $event)" />
</template>

<script setup lang="ts">
import { computed, getCurrentInstance, ref } from 'vue'
import type { OcVisual } from '../../visual/visual.types'
import type { PropertyEditorFieldDefinition, PropertyFieldCapabilities } from '../propertyEditor.types'
import PickerField from './PickerField.vue'
import { useFilePickerSource } from './useFilePickerSource'

type Definition = Extract<PropertyEditorFieldDefinition, { fieldType: 'filePath' }>

const props = defineProps<{
  definition: Definition
  /** 相对路径，资源包里的带包前缀。 */
  value: unknown
  capabilities?: PropertyFieldCapabilities
}>()
const emit = defineEmits<{ 'update:value': [value: string] }>()

const translate = getCurrentInstance()?.appContext.config.globalProperties.$t as ((key: string) => string) | undefined
const tr = (key: string, fallback: string): string => translate?.(key) ?? fallback
const picker = ref<InstanceType<typeof PickerField> | null>(null)
defineExpose({ activate: () => picker.value?.activate() })

const current = computed(() => (props.value == null ? '' : String(props.value)).replace(/\\/g, '/'))
const label = current
const visual = computed<OcVisual>(() => ({
  type: 'icon', icon: props.definition.filter?.target === 'directory' ? 'mdiFolder' : 'mdiFileOutline', iconTone: 'muted',
}))
const sources = [useFilePickerSource({
  scopes: () => props.capabilities?.files ?? [],
  root: () => props.definition.root,
  filter: () => props.definition.filter,
  resolveThumbnail: reference => props.capabilities?.resolveImagePreview?.(reference) ?? null,
})]
</script>
