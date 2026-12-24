<!-- 业务 加入别人的牌桌：粘贴邀请地址，填一个昵称。 -->
<template>
  <OcDialog as="form" size="sm" :open="open" :title="t('tablePlay.join')" @request-close="emit('close')" @submit="submit">
    <div class="table-join">
      <label class="table-join__field">
        <OcText>{{ t('tablePlay.address') }}</OcText>
        <OcFieldInput :value="address" full-width placeholder="http://192.168.1.5:17326/?code=482915" :aria-invalid="invalid || undefined"
          @input="read($event, 'address')" />
        <OcText v-if="invalid" tone="danger" size="sm" role="alert">{{ t('tablePlay.addressInvalid') }}</OcText>
      </label>
      <label class="table-join__field">
        <OcText>{{ t('tablePlay.nickname') }}</OcText>
        <OcFieldInput :value="nickname" full-width :maxlength="NAME_LIMIT" @input="read($event, 'nickname')" />
      </label>
    </div>
    <template #footer>
      <OcButton type="button" @click="emit('close')">{{ t('projectTemplates.actions.cancel') }}</OcButton>
      <OcButton type="submit" variant="solid" :disabled="!address.trim() || !nickname.trim()">{{ t('tablePlay.join') }}</OcButton>
    </template>
  </OcDialog>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import OcButton from '../../components/base/OcButton.vue'
import OcFieldInput from '../../components/base/OcFieldInput.vue'
import OcText from '../../components/base/OcText.vue'
import OcDialog from '../../components/standard/OcDialog.vue'
import { parseInvite, type TableInvite } from './tableProtocol'

const NAME_LIMIT = 24

const props = defineProps<{ open: boolean; name: string }>()
const emit = defineEmits<{ close: []; join: [invite: TableInvite, name: string] }>()
const { t } = useI18n()

/** 关掉再打开还在：多半是连不上，改一下再试。 */
const address = ref('')
const nickname = ref('')
const invalid = ref(false)
watch(() => props.open, (open) => { if (open) nickname.value = props.name }, { immediate: true })

function read(event: Event, field: 'address' | 'nickname'): void {
  const { value } = event.target as HTMLInputElement
  if (field === 'nickname') nickname.value = value
  else {
    address.value = value
    invalid.value = false
  }
}

function submit(): void {
  const invite = parseInvite(address.value)
  invalid.value = !invite
  if (invite && nickname.value.trim()) emit('join', invite, nickname.value.trim())
}
</script>

<style scoped>
.table-join,
.table-join__field {
  display: flex;
  flex-direction: column;
  gap: var(--oc-space-xs);
}

.table-join {
  gap: var(--oc-space-md);
}
</style>
