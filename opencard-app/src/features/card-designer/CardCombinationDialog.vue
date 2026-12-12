<!-- Feature 「生成组合」窗口：几列卡牌相乘，右边列出会得到哪些卡牌。 -->
<template>
  <OcDialog :open="open" :title="t('cardDesigner.combination.title')" as="form" size="xl"
    height-mode="fixed" height="lg" :scrollable="false" @request-close="emit('close')" @submit="submit">
    <div class="card-combination-dialog">
      <div ref="columnsRef" class="card-combination-dialog__columns" :style="{ flexGrow: columns.length }">
        <template v-for="(column, index) in columns" :key="column.key">
          <OcText v-if="index > 0" size="lg" tone="muted">×</OcText>
          <CardCombinationColumn v-model:selected="column.selected" class="card-combination-dialog__column"
            :cards="availableCards(column)" :known-names="knownNames" :removable="columns.length > 2"
            @add-names="addNames(column, $event)" @remove="columns.splice(index, 1)" />
        </template>
      </div>
      <OcButton type="button" icon-only variant="soft" icon="mdiPlus" :aria-label="t('cardDesigner.combination.addColumn')"
        :data-tooltip="t('cardDesigner.combination.addColumn')" @click="addColumn" />
      <OcText size="lg" tone="muted">=</OcText>
      <OcCard fill class="card-combination-dialog__column"
        :title="t('cardDesigner.combination.count', { count })">
        <OcTree v-if="combinations.length" fill virtualized selection-mode="none" :data="resultTree" />
        <OcEmpty v-else fill tone="muted">
          {{ count ? t('cardDesigner.combination.tooMany', { max: MAX_COMBINATIONS }) : t('cardDesigner.combination.incomplete') }}
        </OcEmpty>
      </OcCard>
    </div>
    <template #footer-start>
      <OcSwitch v-model:checked="excludeFromExport" :label="t('cardDesigner.combination.excludeFromExport')" />
    </template>
    <template #footer>
      <OcButton type="button" @click="emit('close')">{{ t('cardDesigner.customBlock.cancel') }}</OcButton>
      <OcButton type="submit" variant="solid" :disabled="createdCount === 0">
        {{ t('cardDesigner.combination.submit', { count: createdCount }) }}
      </OcButton>
    </template>
  </OcDialog>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import OcButton from '../../components/base/OcButton.vue'
import OcEmpty from '../../components/base/OcEmpty.vue'
import OcSwitch from '../../components/base/OcSwitch.vue'
import OcText from '../../components/base/OcText.vue'
import OcCard from '../../components/standard/OcCard.vue'
import OcDialog from '../../components/standard/OcDialog.vue'
import OcTree from '../../components/standard/OcTree.vue'
import type { CardInstanceRecord } from '../../entities/card/model'
import type { OcNodeCollection } from '../../shared/ui/node/node.types'
import type { DisplayName } from '../workspace/model/projectDictionary'
import CardCombinationColumn from './CardCombinationColumn.vue'
import {
  combinedName, countCombinations, createCardId, listCombinations, MAX_COMBINATIONS, type CombinationCard,
  type CombinationRequest,
} from './cdeCardCombination'
import { cdeNodeName } from './cdeDisplayName'

const props = defineProps<{
  /** 打开时第一列里的卡牌；null 是关闭。 */
  initialCards: readonly CombinationCard[] | null
  instances: readonly CardInstanceRecord[]
  displayName: DisplayName
}>()
const emit = defineEmits<{ close: [], submit: [request: CombinationRequest] }>()
const { t } = useI18n()

type Column = { key: number, selected: string[] }
let nextKey = 0
const createColumn = (cards: readonly CombinationCard[] = []): Column => ({ key: nextKey++, selected: cards.map(card => card.id) })

const open = computed(() => props.initialCards !== null)
const columns = ref<Column[]>([])
const excludeFromExport = ref(true)
const columnsRef = ref<HTMLElement | null>(null)

/** 在窗口里新建的卡牌，生成时勾选了的才加进文档。 */
const drafts = ref<CombinationCard[]>([])
/** 已经继承了别人的多半是上次生成的结果，排在最后。 */
const allCards = computed(() => {
  const inherits = (instance: CardInstanceRecord) => Boolean(instance.extends?.length)
  return [
    ...props.instances.filter(instance => !inherits(instance)),
    ...drafts.value,
    ...props.instances.filter(inherits),
  ].map(({ id, name }) => {
    const raw = name?.trim() || id
    return { id, name: raw, label: cdeNodeName(raw, props.displayName).label }
  })
})
const knownNames = computed(() => new Set(allCards.value.flatMap(card => [card.name, card.label])))
const cardColumns = computed(() => columns.value
  .map(column => allCards.value.filter(card => column.selected.includes(card.id)).map(({ id, name }) => ({ id, name }))))
const count = computed(() => countCombinations(cardColumns.value))
const combinations = computed(() => count.value === 0 || count.value > MAX_COMBINATIONS
  ? [] : listCombinations(props.instances, cardColumns.value))
const createdCount = computed(() => combinations.value.filter(combination => !combination.exists).length)
const resultTree = computed<OcNodeCollection>(() => ({
  rootKeys: combinations.value.map((_, index) => String(index)),
  items: new Map(combinations.value.map(({ cards, exists }, index) => [String(index), {
    ...cdeNodeName(combinedName(cards), props.displayName),
    visual: { type: 'icon', icon: 'mdiViewDashboardEditOutline' },
    ...(exists ? { tone: 'muted' as const, tail: t('cardDesigner.combination.exists') } : {}),
  }])),
  children: new Map(),
}))

watch(() => props.initialCards, cards => {
  if (!cards) return
  columns.value = [createColumn(cards), createColumn()]
  drafts.value = []
  excludeFromExport.value = true
}, { immediate: true })

/** 一张卡牌只能在一列里，自己乘自己没有意义。 */
function availableCards(column: Column) {
  const used = new Set(columns.value.filter(other => other !== column).flatMap(other => other.selected))
  return allCards.value.filter(card => !used.has(card.id))
}

function addNames(column: Column, names: readonly string[]): void {
  drafts.value.push(...names.filter(name => !knownNames.value.has(name)).map(name => ({ id: createCardId(), name })))
  const added = availableCards(column).filter(card => names.includes(card.name) || names.includes(card.label))
  column.selected = [...new Set([...column.selected, ...added.map(card => card.id)])]
}

function addColumn(): void {
  columns.value.push(createColumn())
  void nextTick(() => columnsRef.value?.scrollTo({ left: columnsRef.value.scrollWidth }))
}

function submit(): void {
  if (createdCount.value > 0) emit('submit', { columns: cardColumns.value, excludeFromExport: excludeFromExport.value })
}
</script>

<style scoped>
.card-combination-dialog,
.card-combination-dialog__columns {
  display: flex;
  min-height: 0;
  align-items: center;
  gap: var(--oc-space-sm);
}

.card-combination-dialog {
  flex: 1 1 auto;
}

.card-combination-dialog__columns {
  height: 100%;
  min-width: 0;
  flex: 1 1 0;
  overflow-x: auto;
}

.card-combination-dialog__column {
  min-width: 10rem;
  flex: 1 1 0;
}
</style>
