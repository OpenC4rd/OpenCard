<!-- 能拖上桌的东西：编辑器左侧的物体库，试玩时不在桌上的实物。物体库里把一个物体拖到桌上放下一个，拖一整组按数量放成一摞；来源改过的可以在这里刷新。 -->
<template>
  <OcTree
    fill
    virtualized
    tab-navigation="none"
    selection-mode="multiple"
    :data="library"
    :selected-keys="selectedKeys"
    :expanded-keys="expandedKeys"
    :filter="filter"
    :placeholder="placeholder"
    :drop-rule="stayOut"
    @clear-filter="emit('clear-filter')"
    @selection-change="selectedKeys = $event.selectedKeys"
    @expansion-change="toggle"
    @action="emit('action', $event)"
  />
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import OcTree from '../../components/standard/OcTree.vue'
import type {
  OcNodeActionEvent, OcNodeCollection, OcNodeDropRefusal, OcNodeExpansionEvent, OcNodeKey,
} from '../../shared/ui/node/node.types'

const props = defineProps<{ library: OcNodeCollection; filter: string; placeholder: string }>()
const emit = defineEmits<{ 'clear-filter': []; action: [event: OcNodeActionEvent] }>()
const { t } = useI18n()

const selectedKeys = ref<OcNodeKey[]>([])
/** 分组默认展开，只记住收起了哪些：新导出的一组出现时就是展开的。 */
const collapsed = ref(new Set<OcNodeKey>())
const expandedKeys = computed(() => props.library.rootKeys.filter(key => !collapsed.value.has(key)))

function toggle({ key, expanded }: OcNodeExpansionEvent): void {
  const next = new Set(collapsed.value)
  if (expanded) next.delete(key)
  else next.add(key)
  collapsed.value = next
}

/** 物体库自己不接收拖放。 */
const stayOut = (): OcNodeDropRefusal => ({ denied: t('ocstateEditor.library.dragOut') })
</script>
