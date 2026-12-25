<!-- 业务 许可证输入框：可以随便写，也可以从常见许可证里挑一个。 -->
<template>
  <OcFieldInput ref="fieldRef" variant="underline" full-width :value="license" :maxlength="MAX_PACKAGE_LICENSE_LENGTH"
    :placeholder="t('resourcePackage.licensePlaceholder')" autocomplete="off" spellcheck="false"
    role="combobox" aria-autocomplete="list" :aria-expanded="isOpen" :aria-controls="listId"
    :aria-activedescendant="activeDescendantId"
    @click="openList" @input="update(($event.target as HTMLInputElement).value)" @keydown="handleKeydown" />
  <OcCompletionPopup :list="list" @select="select" />
</template>

<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import OcFieldInput from '../../../components/base/OcFieldInput.vue'
import OcCompletionPopup from '../../../components/standard/OcCompletionPopup.vue'
import { useCompletionList } from '../../../shared/ui/useCompletionList'
import { MAX_PACKAGE_LICENSE_LENGTH } from '../model/resourcePackage'

const SUGGESTIONS = ['CC BY 4.0', 'CC BY-SA 4.0', 'CC0 1.0', 'OFL 1.1', 'MIT', 'All rights reserved']
  .map(name => ({ key: name, label: name }))

const license = defineModel<string>({ required: true })
const { t } = useI18n()
const fieldRef = ref<InstanceType<typeof OcFieldInput> | null>(null)
const isSuggestion = computed(() => SUGGESTIONS.some(item => item.key === license.value))
const list = useCompletionList(
  () => isSuggestion.value ? SUGGESTIONS
    : SUGGESTIONS.filter(item => item.label.toLowerCase().includes(license.value.trim().toLowerCase())),
  () => fieldRef.value?.$el ?? null,
)
const { open: isOpen, id: listId, activeKey, activeItem, activeDescendantId } = list

/** 空着时不预选：点一下再按回车是提交，不能替用户声明一个许可证。 */
function openList(): void {
  list.show()
  if (!license.value) activeKey.value = null
  else if (isSuggestion.value) activeKey.value = license.value
}

async function update(value: string): Promise<void> {
  license.value = value
  await nextTick()
  if (value) openList()
  else list.close()
}

function select(key: string): void {
  license.value = key
  list.close()
}

function handleKeydown(event: KeyboardEvent): void {
  // WebKit 里确认输入法组词的回车，isComposing 可能已经是 false，只剩 keyCode 229。
  if (event.isComposing || event.keyCode === 229) return
  if (event.key === 'ArrowDown' && !(isOpen.value && activeKey.value)) {
    event.preventDefault()
    list.show()
  } else if (!list.handleKeydown(event) && event.key === 'Enter'
    && isOpen.value && activeItem.value) {
    event.preventDefault()
    select(activeItem.value.key)
  }
}
</script>
