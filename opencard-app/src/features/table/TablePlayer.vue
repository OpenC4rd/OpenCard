<!-- 业务 牌桌：和编辑器同一块画布，动的是主机上的那张桌子；右侧是不在桌上的东西和桌边的人。 -->
<template>
  <ProjectResourceWorkbench layout-key="playtest" filterable :inspector-title="t('ocstateEditor.offTable')"
    :footer-title="t('tablePlay.players')">
    <div class="table-player">
      <OcstateCanvas :state="board" :actions="actions" :label="t('ocstateEditor.viewport', { name })"
        :empty-text="t('ocstateEditor.empty')" />
      <OcText v-if="notice" class="table-player__notice" :class="`is-${notice}`" role="status">{{ t(`tablePlay.${notice}`) }}</OcText>
    </div>
    <template #inspector="{ filter, clearFilter }">
      <OcstateLibrary :library="offTable" :filter="filter" :placeholder="t('ocstateEditor.play.nothingOffTable')"
        @clear-filter="clearFilter" @action="actions.run($event.actionKey as OcstateCommand, [$event.key])" />
    </template>
    <template #footer>
      <TablePlayers :players="client.players.value" :you="client.you.value" :invites="invites" :seated="seated"
        @add-panel="addPanel" />
    </template>
  </ProjectResourceWorkbench>
</template>

<script setup lang="ts">
import { computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import OcText from '../../components/base/OcText.vue'
import ProjectResourceWorkbench from '../../components/editors/ProjectResourceWorkbench.vue'
import type { OcNodeCollection } from '../../shared/ui/node/node.types'
import OcstateCanvas from '../ocstate/OcstateCanvas.vue'
import OcstateLibrary from '../ocstate/OcstateLibrary.vue'
import type { OcstateCommand } from '../ocstate/ocstateCommands'
import { OFF_TABLE_KEY, buildOcstateTree } from '../ocstate/ocstateTree'
import type { ObjectFile } from '../ocstate/useObjectFiles'
import { useObjectSources, type ObjectSources } from '../ocstate/useObjectSources'
import { useOcstateActions } from '../ocstate/useOcstateActions'
import { notifyWarning } from '../notifications/titlebarNotices'
import { addPanelOp } from './addPanel'
import TablePlayers from './TablePlayers.vue'
import type { TableClient } from './tableClient'
import { useTableBoard } from './useTableBoard'

const props = defineProps<{
  client: TableClient
  name: string
  /** 自己项目里的物体，按牌桌里的键；别人的牌桌是空的。 */
  objects: ReadonlyMap<string, ObjectFile>
  objectSources: ObjectSources
  exportBusy: boolean
  /** 给别人加入用的地址；没开放局域网时是空的。 */
  invites: readonly string[]
}>()
const { t } = useI18n()

/** 断线了，或者自己做的事迟迟没有答复。 */
const notice = computed(() => (props.client.status.value === 'offline' ? 'offline' : props.client.slow.value ? 'slow' : null))
const board = useTableBoard(props.client, () => props.objects, t)
const sources = useObjectSources(() => [...props.objects.values()], props)
const actions = useOcstateActions(board, sources, 'play')

// 自己洗完，原来选中的可能埋进去了，改选新的最上面那张
watch(props.client.outcome, (outcome) => {
  const top = outcome?.ops[outcome.ops.length - 1]
  if (outcome?.kind === 'shuffle' && outcome.mine && actions.selected.value.length === 1 && top && 'id' in top) {
    actions.selected.value = [top.id]
  }
}, { flush: 'sync' })

const seated = computed(() => new Set(Object.values(board.document.value?.entities ?? {}).flatMap(({ player }) => player ?? [])))
function addPanel(): void {
  if (!board.document.value || !board.table.value) return
  // 编号随机取：和看不见的东西重了也没法知道
  const op = addPanelOp(board.document.value, board.table.value, `panel-${crypto.randomUUID().slice(0, 8)}`)
  if (op) actions.edit({ label: t('tablePlay.addPanel'), ops: [op] })
  else notifyWarning(t('tablePlay.noRoomForPanel'))
}

/** 只列最外层：装在它们里面的跟着一起上桌。 */
const offTable = computed((): OcNodeCollection => {
  if (!board.document.value) return { rootKeys: [], items: new Map(), children: new Map() }
  const { items, children } = buildOcstateTree(board.document.value, board.table.value?.root.id, {
    offTable: '', slotHidden: '', objectName: key => board.objectFile(key)?.name ?? key ?? '?',
    contextActions: id => () => actions.menu([id]),
  })
  return { rootKeys: children.get(OFF_TABLE_KEY) ?? [], items, children: new Map() }
})
</script>

<style scoped>
.table-player {
  position: relative;
  width: 100%;
  height: 100%;
}

/* 浮在画布上面，出现和消失时桌子不跟着挪 */
.table-player__notice {
  position: absolute;
  top: var(--oc-space-xs);
  left: 50%;
  padding: var(--oc-space-2xs) var(--oc-space-sm);
  border-radius: var(--oc-radius-control);
  background: var(--oc-bg-raised);
  white-space: nowrap;
  transform: translateX(-50%);
  pointer-events: none;
}

.table-player__notice.is-offline {
  color: var(--oc-fg-danger);
}
</style>
