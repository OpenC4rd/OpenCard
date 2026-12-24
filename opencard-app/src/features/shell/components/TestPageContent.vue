<!-- 测试空间的内容区：正在玩的那张牌桌；没有牌桌，或者连不上、被关掉时说明怎么回事、接着能做什么。 -->
<template>
  <TablePlayer v-if="client?.document.value && !ended" :key="client.id" :client="client" :name="name" :objects="objects"
    :object-sources="objectSources" :export-busy="exportBusy" :invites="invites" />
  <OcEmpty v-else icon="mdiCheckerboard" tone="muted" fill>
    <span role="status">{{ message }}</span>
    <OcButton v-if="!busy" variant="soft" icon="mdiAccountGroupOutline" @click="onJoin()">{{ t('tablePlay.join') }}</OcButton>
  </OcEmpty>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import OcButton from '../../../components/base/OcButton.vue'
import OcEmpty from '../../../components/base/OcEmpty.vue'
import type { ObjectFile } from '../../ocstate/useObjectFiles'
import type { ObjectSources } from '../../ocstate/useObjectSources'
import TablePlayer from '../../table/TablePlayer.vue'
import type { TableClient } from '../../table/tableClient'

defineOptions({ name: 'TestPageContent' })
const props = defineProps<{
  client: TableClient | null
  /** 正在启动主机。 */
  starting: boolean
  name: string
  objects: ReadonlyMap<string, ObjectFile>
  objectSources: ObjectSources
  exportBusy: boolean
  invites: readonly string[]
  emptyText: string
  onJoin: () => void
}>()
const { t } = useI18n()

const REFUSALS = ['code', 'full', 'version', 'replaced']
const status = computed(() => props.client?.status.value)
const ended = computed(() => status.value === 'failed' || status.value === 'refused' || status.value === 'closed')
const busy = computed(() => props.starting || Boolean(props.client && !ended.value))
const message = computed(() => {
  if (props.starting) return t('tablePlay.starting')
  if (!status.value) return props.emptyText
  if (status.value === 'refused') {
    const reason = props.client!.refusal.value
    return t(`tablePlay.refused.${REFUSALS.includes(reason) ? reason : 'other'}`)
  }
  return t(`tablePlay.${ended.value ? status.value : 'connecting'}`)
})
</script>
