<!-- 图片源属性字段：项目图标和图片文件列在同一棵树里。 -->
<template>
  <PickerField ref="picker" :name="definition.title" :readonly="definition.isReadonly" :value="current" :label="label"
    :visual="visual" :sources="sources" :manage="manage"
    :placeholder="definition.placeholder ?? tr('propertyEditor.imageSource.placeholder', '选择图片或图标...')"
    :empty-text="tr('propertyEditor.imageSource.empty', '没有可用的图片或图标')"
    :clear-label="tr('propertyEditor.imageSource.clearSelection', '清除已选图片')"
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

type Definition = Extract<PropertyEditorFieldDefinition, { fieldType: 'imageSource' }>

const DEFAULT_FILTER: FilePathFilter = { target: 'file', pattern: '*.{png,jpg,jpeg,webp,gif,svg,bmp,avif}' }

const props = defineProps<{
  definition: Definition
  /** 图片文件路径或 `icon:` 引用，资源包里的带包前缀。 */
  value: unknown
  capabilities?: PropertyFieldCapabilities
}>()
const emit = defineEmits<{ 'update:value': [value: string] }>()

const translate = getCurrentInstance()?.appContext.config.globalProperties.$t as ((key: string) => string) | undefined
const tr = (key: string, fallback: string): string => translate?.(key) ?? fallback
const picker = ref<InstanceType<typeof PickerField> | null>(null)
defineExpose({ activate: () => picker.value?.activate() })

const current = computed(() => (props.value == null ? '' : String(props.value)).replace(/\\/g, '/'))
const scopes = computed(() => props.capabilities?.icons ?? [])
const matchedIcon = computed(() => scopes.value
  .flatMap(scope => scope.series.flatMap(series => series.entries)).find(entry => entry.value === current.value))
const label = computed(() => matchedIcon.value ? `${matchedIcon.value.name} (${matchedIcon.value.value})` : current.value)
const visual = computed<OcVisual>(() => {
  if (matchedIcon.value) return { type: 'style', style: matchedIcon.value.previewStyle, label: matchedIcon.value.name }
  const isIcon = /(?:^|#)icon:/i.test(current.value)
  const src = current.value && !isIcon ? props.capabilities?.resolveImagePreview?.(current.value) : null
  return src ? { type: 'image', src, label: current.value }
    : { type: 'icon', icon: isIcon ? 'mdiStickerEmoji' : 'mdiImageOutline', iconTone: 'muted' }
})
const sources = [
  createPickerSource(() => [{
    key: 'icons',
    label: tr('propertyEditor.imageSource.icons', '项目图标'),
    icon: 'mdiStickerEmoji',
    children: groupByPackage(scopes.value, scope => scope.series.map(series => ({
      key: series.key,
      label: series.name,
      icon: 'mdiStickerEmoji',
      children: series.entries.map(entry => ({
        value: entry.value,
        label: entry.name,
        searchText: `${series.key}/${entry.iconKey}`,
        tail: `${series.key}/${entry.iconKey}`,
        // 用到这一行时才取图样。
        get visual() { return { type: 'style' as const, style: entry.previewStyle, label: entry.name } },
      })),
    }))),
  }]),
  useFilePickerSource({
    scopes: () => props.capabilities?.files ?? [],
    root: () => props.definition.root,
    filter: () => props.definition.filter ?? DEFAULT_FILTER,
    resolveThumbnail: reference => props.capabilities?.resolveImagePreview?.(reference) ?? null,
    hideOutput: { value: () => current.value },
  }),
]
const manage = computed(() => {
  const run = props.capabilities?.manage?.icons
  return run && { key: 'manage', icon: 'mdiOpenInNew' as const, title: tr('propertyEditor.manageIcons', '管理图标…'), run }
})
</script>
