<!-- 业务 集市页内容：货架和整页详情，点开一个素材包就换成它的详情。只收数据，不碰网络和文件。 -->
<template>
  <div ref="scroller" class="market-page" :aria-busy="loading">
    <MarketPackageDetails v-if="current && version" :key="current.key" class="market-page__column" :package="current" :version="version"
      :market-label="marketLabel(current.repository)" :stored="isStored(version)"
      :progress="downloads.get(version.fingerprint)?.progress ?? null" :installing="installing.includes(version.fingerprint)"
      :project="project" @back="closeDetails" @select-version="emit('select', current.key, $event)"
      @open-page="emit('open-page', $event)" @download="emit('download', $event)" @install="emit('install', $event)" />
    <OcEmpty v-else-if="packages.length === 0 && !loading" icon="mdiStorefront" tone="muted" fill role="status">
      {{ t(error ? `market.errors.${error}` : 'market.empty') }}
      <OcButton v-if="error" size="sm" variant="outline" icon="mdiRefresh" @click="emit('retry')">{{ t('market.retry') }}</OcButton>
    </OcEmpty>
    <div v-else class="market-page__column">
      <OcFieldInput type="search" full-width :value="query" :placeholder="t('market.search')"
        :aria-label="t('market.search')" autocomplete="off" spellcheck="false"
        @input="emit('update:query', ($event.target as HTMLInputElement).value)" />
      <div v-if="packages.length === 0" class="market-page__shelf" role="status" :aria-label="t('market.loading')">
        <span v-for="index in 6" :key="index" class="market-page__skeleton"><OcSkeleton height="md" /><OcSkeleton width="sm" /></span>
      </div>
      <OcEmpty v-else-if="visible.length === 0" icon="mdiMagnify" tone="muted" fill role="status">{{ t('market.noMatches') }}</OcEmpty>
      <ul v-else class="market-page__shelf">
        <li v-for="pkg in visible" :key="pkg.key">
          <MarketPackageCard :package="pkg" :badges="badges(pkg)" :data-market-key="pkg.key" @click="openDetails(pkg.key)" />
        </li>
      </ul>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import OcButton from '../../../components/base/OcButton.vue'
import OcEmpty from '../../../components/base/OcEmpty.vue'
import OcFieldInput from '../../../components/base/OcFieldInput.vue'
import OcSkeleton from '../../../components/base/OcSkeleton.vue'
import type { OcNodeBadge } from '../../../shared/ui/node/node.types'
import type { StoredResourcePackage } from '../../workspace/model/storedResourcePackage'
import { findMarketUpdate, matchesMarketQuery, type MarketPackage, type MarketVersion } from '../model/marketIndex'
import { isSameRepository, OFFICIAL_MARKET_REPOSITORY } from '../model/marketRepository'
import type { MarketErrorCode } from '../services/marketService'
import type { MarketDownload } from '../store/marketStore'
import MarketPackageCard from './MarketPackageCard.vue'
import MarketPackageDetails, { type MarketProject } from './MarketPackageDetails.vue'

defineOptions({ name: 'MarketPageContent' })

const props = defineProps<{
  /** 选中来源里的全部包，已排好序。 */
  packages: readonly MarketPackage[]
  loading: boolean
  /** 只在一个包都没有时显示。 */
  error: MarketErrorCode | null
  query: string
  /** 正在看详情的素材包；空串表示在货架上。 */
  selectedKey: string
  /** 空串表示默认版本。 */
  selectedVersion: string
  storedPackages: readonly StoredResourcePackage[]
  downloads: ReadonlyMap<string, MarketDownload>
  /** 正在装进项目的包，按指纹。 */
  installing: readonly string[]
  project: MarketProject | null
}>()
const emit = defineEmits<{
  'update:query': [query: string]
  select: [key: string, version: string]
  retry: []
  'open-page': [url: string]
  download: [version: MarketVersion]
  install: [version: MarketVersion]
}>()
const { t } = useI18n()

const visible = computed(() => props.packages.filter(pkg => matchesMarketQuery(pkg, props.query)))
const current = computed(() => props.packages.find(({ key }) => key === props.selectedKey))
const version = computed(() => current.value
  ?.versions.find(candidate => candidate.version === props.selectedVersion) ?? current.value?.latest)

const scroller = ref<HTMLElement | null>(null)
/** 从详情回来时还停在刚才的位置，焦点也还在那张卡片上。 */
let shelfScrollTop = 0
async function openDetails(key: string): Promise<void> {
  shelfScrollTop = scroller.value?.scrollTop ?? 0
  emit('select', key, '')
  await nextTick()
  if (scroller.value) scroller.value.scrollTop = 0
}
async function closeDetails(): Promise<void> {
  const key = props.selectedKey
  emit('select', '', '')
  await nextTick()
  if (scroller.value) scroller.value.scrollTop = shelfScrollTop
  const cards = [...scroller.value?.querySelectorAll<HTMLElement>('[data-market-key]') ?? []]
  cards.find(card => card.dataset.marketKey === key)?.focus({ preventScroll: true })
}

function marketLabel(repository: string): string {
  return isSameRepository(repository, OFFICIAL_MARKET_REPOSITORY) ? t('market.official') : repository
}

function isStored({ fingerprint }: MarketVersion): boolean {
  return props.storedPackages.some(pack => pack.fingerprint === fingerprint)
}

function badges(pkg: MarketPackage): OcNodeBadge[] {
  const owned = props.storedPackages.filter(({ coordinate }) => coordinate.startsWith(`${pkg.identity}@`))
  const outdated = owned.length > 0 && owned.every(({ coordinate }) => findMarketUpdate([pkg], coordinate))
  return [
    ...(pkg.latest.verified ? [{
      type: 'badge' as const, icon: 'mdiCheckDecagram' as const, tone: 'accent' as const,
      label: t('market.verifiedBy', { market: marketLabel(pkg.repository) }),
    }] : []),
    ...(outdated ? [{
      type: 'badge' as const, icon: 'mdiArrowUpBoldCircleOutline' as const, tone: 'accent' as const,
      label: t('market.updateAvailable', { version: pkg.latest.version }),
    }] : isStored(pkg.latest) ? [{
      type: 'badge' as const, icon: 'mdiCheck' as const, tone: 'success' as const, label: t('market.downloaded'),
    }] : []),
  ]
}
</script>

<style scoped>
.market-page {
  height: 100%;
  overflow: auto;
}

.market-page__column {
  display: flex;
  flex-direction: column;
  gap: var(--oc-space-lg);
  box-sizing: border-box;
  min-height: 100%;
  max-width: calc(var(--oc-content-width-md) * 1.5);
  margin: 0 auto;
  padding: var(--oc-space-lg);
}

.market-page__shelf {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, var(--oc-album-card-min-width) * 2), 1fr));
  gap: var(--oc-space-md);
  list-style: none;
}

/* 与卡片同高，读完以后卡片出现在原位。 */
.market-page__skeleton {
  display: flex;
  height: calc(var(--oc-album-tile-min-width) + var(--oc-space-md) * 2);
  flex-direction: column;
  justify-content: center;
  gap: var(--oc-space-sm);
  padding: var(--oc-space-md);
  border: var(--oc-border-width) solid var(--oc-border-muted);
  border-radius: var(--oc-radius-surface);
}
</style>
