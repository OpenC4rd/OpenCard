<!-- 业务 桌边的人：每个人的图片同步到哪了，谁还没有面板；开放局域网后给出邀请地址和二维码。 -->
<template>
  <div class="table-players">
    <OcRow v-for="player in players" :key="player.id" :class="{ 'is-disabled': !player.online }">
      <template #title>{{ player.name }}</template>
      <template #append>
        <OcText v-for="part in describe(player)" :key="part" tone="muted" size="sm">{{ part }}</OcText>
      </template>
    </OcRow>
    <OcButton v-if="isHost" class="table-players__add" variant="soft" icon="mdiAccountPlusOutline" @click="emit('add-panel')">
      {{ t('tablePlay.addPanel') }}
    </OcButton>
    <div v-if="invite" class="table-players__invite">
      <OcText tone="muted" size="sm">{{ t('tablePlay.inviteHint') }}</OcText>
      <OcSelect v-if="invites.length > 1" :model-value="invite" :options="invites.map(value => ({ value, label: value }))"
        :aria-label="t('tablePlay.address')" @update:model-value="chosen = $event" />
      <OcText v-else class="table-players__address">{{ invite }}</OcText>
      <OcButton variant="soft" icon="mdiContentCopy" @click="copy">{{ t('tablePlay.copy') }}</OcButton>
      <img v-if="qrCode" class="table-players__qr" :src="qrCode" :alt="t('tablePlay.qrCode')" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import QRCode from 'qrcode'
import OcButton from '../../components/base/OcButton.vue'
import OcText from '../../components/base/OcText.vue'
import OcRow from '../../components/standard/OcRow.vue'
import OcSelect from '../../components/standard/OcSelect.vue'
import { notifyError, notifySuccess } from '../notifications/titlebarNotices'
import type { TablePlayer } from './tableProtocol'

const props = defineProps<{
  players: readonly TablePlayer[]
  you: string
  invites: readonly string[]
  /** 已经绑定了面板的人。 */
  seated: ReadonlySet<string>
}>()
const emit = defineEmits<{ 'add-panel': [] }>()
const { t } = useI18n()

const isHost = computed(() => Boolean(props.players.find(({ id }) => id === props.you)?.host))

function describe({ id, host, online, ping, assets }: TablePlayer): string[] {
  const sync = !assets ? '' : assets.done >= assets.total ? t('tablePlay.synced') : `${assets.done}/${assets.total}`
  return [
    ...(host ? [t('tablePlay.host')] : []),
    ...(id === props.you ? [t('tablePlay.you')] : []),
    // 加面板是房主的事，只提醒他
    ...(isHost.value && online && !props.seated.has(id) ? [t('tablePlay.noPanel')] : []),
    online ? sync : t('tablePlay.away'),
    // 房主就在主机那台电脑上，没有延迟可说
    ...(online && !host && ping !== undefined ? [`${ping} ms`] : []),
  ].filter(Boolean)
}

/** 电脑可能同时连着几个网络，每个网络一个地址。 */
const chosen = ref('')
const invite = computed(() => (props.invites.includes(chosen.value) ? chosen.value : props.invites[0]))
/** 用图片而不是直接画，深色主题下也是白底黑码，才扫得出来。 */
const qrCode = ref('')
watch(invite, async (address) => {
  qrCode.value = ''
  const svg = address && await QRCode.toString(address, { type: 'svg', margin: 2 })
  if (svg && address === invite.value) qrCode.value = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`
}, { immediate: true })

async function copy(): Promise<void> {
  try {
    await navigator.clipboard.writeText(invite.value!)
    notifySuccess(t('tablePlay.copied'), 'mdiContentCopy')
  } catch {
    notifyError(t('tablePlay.copyFailed'))
  }
}
</script>

<style scoped>
.table-players {
  padding: var(--oc-space-xs);
}

.table-players__add {
  width: 100%;
}

.table-players__invite {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: var(--oc-space-xs);
  padding: var(--oc-space-sm);
}

.table-players__address {
  overflow-wrap: anywhere;
  user-select: text;
  -webkit-user-select: text;
}

.table-players__qr {
  width: 100%;
  border-radius: var(--oc-radius-control);
}
</style>
