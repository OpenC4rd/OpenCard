<!-- Feature 组合列：「生成组合」里的一列，直接列出可用的卡牌，点一下勾选，也可以输入名字新建。 -->
<template>
  <OcCard fill :title="t('cardDesigner.combination.selected', { count: selected.length })"
    :actions="removable ? [{ key: 'remove', icon: 'mdiClose', title: t('cardDesigner.combination.removeColumn') }] : []"
    @action="emit('remove')">
    <div class="card-combination-column__search">
      <OcFieldInput full-width :value="query" :placeholder="t('cardDesigner.combination.search')"
        :aria-label="t('cardDesigner.combination.search')" autocomplete="off" spellcheck="false"
        @input="query = ($event.target as HTMLInputElement).value" @keydown.enter="handleEnter" />
      <OcButton v-if="missingNames.length" type="button" variant="soft" icon="mdiPlus" @click="addNames">
        {{ t(`cardDesigner.combination.${missingNames.length > 1 ? 'createMany' : 'create'}`,
          { name: missingNames[0], count: missingNames.length }) }}
      </OcButton>
    </div>
    <OcTree fill virtualized role="listbox" selection-mode="multiple" scroll-to-selection
      :data="treeData" :selected-keys="selected" @selection-change="handleSelection" />
  </OcCard>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import OcButton from '../../components/base/OcButton.vue'
import OcFieldInput from '../../components/base/OcFieldInput.vue'
import OcCard from '../../components/standard/OcCard.vue'
import OcTree from '../../components/standard/OcTree.vue'
import type { OcNodeCollection, OcNodeSelectionEvent } from '../../shared/ui/node/node.types'
import { createFilterMatcher } from '../../shared/ui/node/nodeFilter'
import type { CombinationCard } from './cdeCardCombination'

const props = defineProps<{
  /** 这一列能选的卡牌；别的列选走的不在里面。 */
  cards: readonly (CombinationCard & { label: string })[]
  /** 勾选的卡牌 id。 */
  selected: readonly string[]
  /** 已经有的全部名字，输入它们不会新建。 */
  knownNames: ReadonlySet<string>
  removable: boolean
}>()
const emit = defineEmits<{
  'update:selected': [ids: string[]]
  /** 勾选这些名字的卡牌，没有的先新建。 */
  'add-names': [names: string[]]
  remove: []
}>()
const { t } = useI18n()

const query = ref('')
/** 一次可以输入几个名字，列表留下命中任意一个的。 */
const names = computed(() => [...new Set(query.value.split(/[、,，]/).map(name => name.trim()).filter(Boolean))])
const missingNames = computed(() => names.value.filter(name => !props.knownNames.has(name)))

const treeData = computed<OcNodeCollection>(() => {
  const matchers = names.value.map(createFilterMatcher)
  const shown = props.cards.filter(card => matchers.length === 0 || matchers.some(matches => matches?.(card.label)))
  const selected = new Set(props.selected)
  return {
    rootKeys: shown.map(card => card.id),
    items: new Map(shown.map(({ id, label }) => [id, {
      label,
      visual: selected.has(id)
        ? { type: 'icon', icon: 'mdiCheckboxMarkedOutline', iconTone: 'active' }
        : { type: 'icon', icon: 'mdiCheckboxBlankOutline', iconTone: 'muted' },
    }])),
    children: new Map(),
  }
})

/** 点一下就是勾上或取消，不清掉别的；按住 Shift 点是把这一段都勾上。 */
function handleSelection({ triggerKey, selectedKeys }: OcNodeSelectionEvent): void {
  const added = selectedKeys.length > 1 && selectedKeys.includes(triggerKey)
  emit('update:selected', added
    ? [...new Set([...props.selected, ...selectedKeys])]
    : props.selected.includes(triggerKey)
      ? props.selected.filter(id => id !== triggerKey)
      : [...props.selected, triggerKey])
}

/** 回车是加卡牌，不提交整个窗口；输入法确认候选词的回车不算。 */
function handleEnter(event: KeyboardEvent): void {
  if (event.isComposing) return
  event.preventDefault()
  addNames()
}

function addNames(): void {
  if (names.value.length > 0) emit('add-names', names.value)
  query.value = ''
}
</script>

<style scoped>
.card-combination-column__search {
  display: flex;
  flex: 0 0 auto;
  flex-direction: column;
  gap: var(--oc-space-xs);
  margin-bottom: var(--oc-space-xs);
}
</style>
