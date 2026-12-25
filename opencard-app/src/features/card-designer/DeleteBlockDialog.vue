<!-- 选中卡牌时删除块的提醒：块是整套卡共用的，只想在这张卡上不显示应改「可见性」。 -->
<template>
  <OcDialog :open="Boolean(pending)" :title="t('cardDesigner.deleteBlock.title')" size="sm" @request-close="pending = null">
    <div class="delete-block-dialog__body">
      <p>{{ t('cardDesigner.deleteBlock.scope') }}</p>
      <p>{{ t('cardDesigner.deleteBlock.hideInstead') }}</p>
      <OcCheckbox v-model:checked="dontAskAgain" :label="t('cardDesigner.deleteBlock.dontAskAgain')" />
    </div>
    <template #footer>
      <OcButton variant="ghost" @click="pending = null">{{ t('cardDesigner.deleteBlock.cancel') }}</OcButton>
      <OcButton variant="solid" @click="confirm">{{ t('cardDesigner.deleteBlock.confirm') }}</OcButton>
    </template>
  </OcDialog>
</template>

<script setup lang="ts">
import { ref, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import OcButton from '../../components/base/OcButton.vue'
import OcCheckbox from '../../components/base/OcCheckbox.vue'
import OcDialog from '../../components/standard/OcDialog.vue'
import { useAppSettingsStore } from '../settings/store/appSettingsStore'

const props = defineProps<{ cardSelected: boolean }>()

const { t } = useI18n()
const settingsStore = useAppSettingsStore()
const pending = shallowRef<(() => void) | null>(null)
const dontAskAgain = ref(false)

/** 选中母版或关掉提醒时直接删。 */
function request(run: () => void): void {
  if (!props.cardSelected || !settingsStore.settings.value.workspace.confirmBlockDelete) return run()
  dontAskAgain.value = false
  pending.value = run
}

function confirm(): void {
  const run = pending.value
  pending.value = null
  if (dontAskAgain.value) settingsStore.updateSetting('workspace.confirmBlockDelete', false)
  run?.()
}

defineExpose({ request })
</script>

<style scoped>
.delete-block-dialog__body {
  display: grid;
  gap: var(--oc-space-sm);
}

.delete-block-dialog__body p {
  margin: 0;
}
</style>
