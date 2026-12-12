<!-- 自定义块来源属性字段：已注册的块和 .ocblock 文件列在同一棵树里。 -->
<template>
  <PickerField ref="picker" :name="definition.title" :readonly="definition.isReadonly" :value="current" :label="label"
    :visual="visual" :sources="sources" :manage="manage"
    :placeholder="definition.placeholder ?? tr('propertyEditor.customBlockSource.placeholder', '选择自定义块...')"
    :empty-text="tr('propertyEditor.customBlockSource.empty', '没有可用的自定义块')"
    :clear-label="tr('propertyEditor.customBlockSource.clearSelection', '清除已选自定义块')"
    @update:value="emit('update:value', $event)" />
</template>

<script setup lang="ts">
import { computed, getCurrentInstance, ref } from 'vue'
import type { FilePathFilter } from '../../../model/filePath'
import type { OcVisual } from '../../visual/visual.types'
import type { PropertyEditorFieldDefinition, PropertyFieldCapabilities } from '../propertyEditor.types'
import PickerField from './PickerField.vue'
import { createPickerSource, groupByPackage } from './pickerSource'
import { useFilePickerSource } from './useFilePickerSource'

type Definition = Extract<PropertyEditorFieldDefinition, { fieldType: 'customBlockSource' }>

const DEFAULT_FILTER: FilePathFilter = { target: 'file', pattern: '*.ocblock' }

const props = defineProps<{
  definition: Definition
  /** `block:` 引用或 .ocblock 文件路径，资源包里的带包前缀。 */
  value: unknown
  capabilities?: PropertyFieldCapabilities
}>()
const emit = defineEmits<{ 'update:value': [value: string] }>()

const translate = getCurrentInstance()?.appContext.config.globalProperties.$t as ((key: string) => string) | undefined
const tr = (key: string, fallback: string): string => translate?.(key) ?? fallback
const picker = ref<InstanceType<typeof PickerField> | null>(null)
defineExpose({ activate: () => picker.value?.activate() })

const current = computed(() => (props.value == null ? '' : String(props.value)).replace(/\\/g, '/'))
const scopes = computed(() => props.capabilities?.customBlocks ?? [])
const matchedBlock = computed(() => scopes.value
  .flatMap(scope => scope.collections.flatMap(collection => collection.entries)).find(entry => entry.value === current.value))
const label = computed(() => matchedBlock.value ? `${matchedBlock.value.name} (${matchedBlock.value.value})` : current.value)
const visual = computed<OcVisual>(() => ({
  type: 'icon', icon: !current.value || /(?:^|#)block:/i.test(current.value) ? 'mdiToyBrickOutline' : 'mdiFileOutline', iconTone: 'muted',
}))
const sources = [
  createPickerSource(() => [{
    key: 'blocks',
    label: tr('propertyEditor.customBlockSource.registered', '已注册块'),
    icon: 'mdiToyBrickOutline',
    children: groupByPackage(scopes.value, scope => scope.collections.map(collection => ({
      key: collection.key,
      label: collection.name,
      icon: 'mdiFolder',
      children: collection.entries.map(entry => ({
        value: entry.value,
        label: entry.name,
        searchText: `${collection.key}/${entry.blockKey}`,
        tail: `${collection.key}/${entry.blockKey}`,
        visual: { type: 'icon', icon: 'mdiToyBrickOutline' },
      })),
    }))),
  }]),
  useFilePickerSource({
    scopes: () => props.capabilities?.files ?? [],
    root: () => props.definition.root,
    filter: () => props.definition.filter ?? DEFAULT_FILTER,
  }),
]
const manage = computed(() => {
  const run = props.capabilities?.manage?.customBlocks
  return run && { key: 'manage', icon: 'mdiOpenInNew' as const, title: tr('propertyEditor.manageCustomBlocks', '管理自定义块…'), run }
})
</script>
