<!-- 自定义块来源属性字段：从项目和资源包里挑一个 .ocblock 文件。 -->
<template>
  <PickerField ref="picker" :name="definition.title" :readonly="definition.isReadonly" :value="current" :label="current"
    :visual="{ type: 'icon', icon: 'mdiToyBrickOutline', iconTone: 'muted' }" :sources="sources"
    :placeholder="definition.placeholder ?? tr('propertyEditor.customBlockSource.placeholder', '选择自定义块...')"
    :empty-text="tr('propertyEditor.customBlockSource.empty', '没有可用的自定义块')"
    :clear-label="tr('propertyEditor.customBlockSource.clearSelection', '清除已选自定义块')"
    @update:value="emit('update:value', $event)" />
</template>

<script setup lang="ts">
import { computed, getCurrentInstance, ref } from 'vue'
import type { FilePathFilter } from '../../../model/filePath'
import type { PropertyEditorFieldDefinition, PropertyFieldCapabilities } from '../propertyEditor.types'
import PickerField from './PickerField.vue'
import { useFilePickerSource } from './useFilePickerSource'

type Definition = Extract<PropertyEditorFieldDefinition, { fieldType: 'customBlockSource' }>

const DEFAULT_FILTER: FilePathFilter = { target: 'file', pattern: '*.ocblock' }

const props = defineProps<{
  definition: Definition
  /** .ocblock 文件路径，资源包里的带包前缀。 */
  value: unknown
  capabilities?: PropertyFieldCapabilities
}>()
const emit = defineEmits<{ 'update:value': [value: string] }>()

const translate = getCurrentInstance()?.appContext.config.globalProperties.$t as ((key: string) => string) | undefined
const tr = (key: string, fallback: string): string => translate?.(key) ?? fallback
const picker = ref<InstanceType<typeof PickerField> | null>(null)
defineExpose({ activate: () => picker.value?.activate() })

const current = computed(() => (props.value == null ? '' : String(props.value)).replace(/\\/g, '/'))
const sources = [
  useFilePickerSource({
    scopes: () => props.capabilities?.files ?? [],
    root: () => props.definition.root,
    filter: () => props.definition.filter ?? DEFAULT_FILTER,
  }),
]
</script>
