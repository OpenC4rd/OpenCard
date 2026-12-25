<!-- 业务 集市里一个素材包的整页详情：换版本、看里面有什么、下载或装进项目。 -->
<template>
  <article class="market-details">
    <OcButton ref="backButton" class="market-details__back" size="sm" variant="ghost" icon="mdiArrowLeft" @click="emit('back')">
      {{ t('market.back') }}
    </OcButton>

    <header class="market-details__hero">
      <span class="market-details__cover"><OcCover :visual="packageCover(version)" size="display" /></span>
      <div class="market-details__intro">
        <OcText as="h2" size="xl" bold class="market-details__wrap">{{ version.title }}</OcText>
        <OcText mono size="sm" tone="muted" class="market-details__wrap">{{ version.coordinate }}</OcText>
        <OcText v-if="version.description" as="p" class="market-details__wrap">
          {{ version.description }}
        </OcText>
        <div class="market-details__actions">
          <OcButton v-if="project" size="lg" variant="solid" :icon="inProject ? 'mdiCheck' : 'mdiPlus'"
            :disabled="inProject || installing" @click="emit('install', version)">
            {{ t(inProject ? 'market.inProject' : 'market.install') }}
          </OcButton>
          <OcButton size="lg" :variant="project ? 'outline' : 'solid'" :icon="stored ? 'mdiCheck' : 'mdiDownload'"
            :disabled="stored || progress !== null" @click="emit('download', version)">
            {{ downloadLabel }}
          </OcButton>
          <OcSelect class="market-details__version" :model-value="version.version" :options="versionOptions"
            :aria-label="t('market.version')" @update:model-value="emit('select-version', $event)" />
        </div>
        <OcText v-if="otherVersions" size="sm" tone="muted">
          {{ t('market.otherVersionInProject', { versions: otherVersions }) }}
        </OcText>
      </div>
    </header>

    <dl class="market-details__facts">
      <div class="market-details__fact">
        <OcText as="dt" size="sm" tone="muted">{{ t('market.verification') }}</OcText>
        <dd v-if="version.verified" class="market-details__verified" :data-tooltip="verifiedBy">
          <OcIcon name="mdiCheckDecagram" tone="accent" size="sm" />{{ t('market.verified') }}
        </dd>
        <dd v-else>{{ t('market.unverified') }}</dd>
      </div>
      <div v-for="row in rows" :key="row.label" class="market-details__fact">
        <OcText as="dt" size="sm" tone="muted">{{ row.label }}</OcText>
        <dd class="market-details__wrap">{{ row.value }}</dd>
      </div>
    </dl>

    <section v-if="version.iconSeries.length">
      <OcText as="h3" bold>{{ t('packageManifest.iconSeries') }}</OcText>
      <ul class="market-details__contents">
        <li v-for="series in version.iconSeries" :key="series.key" class="market-details__item">
          <OcText truncate>{{ series.title }}</OcText>
          <OcText class="market-details__count" tone="muted" size="sm">
            {{ t('packageManifest.iconCount', { count: series.count }) }}
          </OcText>
        </li>
      </ul>
    </section>
    <section v-if="version.fonts.length">
      <OcText as="h3" bold>{{ t('packageManifest.fonts') }}</OcText>
      <ul class="market-details__contents">
        <li v-for="font in version.fonts" :key="font.key" class="market-details__item"><OcText truncate>{{ font.title }}</OcText></li>
      </ul>
    </section>

    <OcButton v-if="version.issue" class="market-details__back" size="sm" variant="ghost" icon="mdiOpenInNew"
      @click="emit('open-page', marketIssueUrl(package.repository, version.issue))">{{ t('market.viewOnGitHub') }}</OcButton>
  </article>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import OcButton from '../../../components/base/OcButton.vue'
import OcIcon from '../../../components/base/OcIcon.vue'
import OcText from '../../../components/base/OcText.vue'
import OcCover from '../../../components/standard/OcCover.vue'
import OcSelect from '../../../components/standard/OcSelect.vue'
import { interfaceLanguage } from '../../../shared/model/interfaceLanguage'
import { formatCacheUsage } from '../../../shared/storage/appCache'
import { marketIssueUrl, packageCover, type MarketPackage, type MarketVersion } from '../model/marketIndex'

/** 打开着的项目里已经有的包。 */
export type MarketProject = { fingerprints: readonly string[]; coordinates: readonly string[] }

defineOptions({ name: 'MarketPackageDetails' })

const props = defineProps<{
  package: MarketPackage
  version: MarketVersion
  /** 来源集市的显示名称。 */
  marketLabel: string
  /** 这个版本已经在软件存储里。 */
  stored: boolean
  /** 0 到 1；没在下载时是 null。 */
  progress: number | null
  installing: boolean
  /** 没打开项目时是 null，不显示「装进项目」。 */
  project: MarketProject | null
}>()
const emit = defineEmits<{
  back: []
  'select-version': [version: string]
  'open-page': [url: string]
  download: [version: MarketVersion]
  install: [version: MarketVersion]
}>()
const { t } = useI18n()

// 点开后原来的卡片已经不在了，焦点交给返回按钮，键盘用户不会掉到页面外
const backButton = ref<InstanceType<typeof OcButton> | null>(null)
onMounted(() => { (backButton.value?.$el as HTMLElement | undefined)?.focus({ preventScroll: true }) })

const versionOptions = computed(() => props.package.versions.map(({ version }) => ({ value: version, label: version })))
const verifiedBy = computed(() => t('market.verifiedBy', { market: props.marketLabel }))
const rows = computed(() => [
  { label: t('market.license'), value: props.version.license || t('market.licenseMissing') },
  { label: t('market.size'), value: formatCacheUsage(props.version.size) },
  { label: t('market.publisher'), value: props.package.contributor },
  { label: t('market.source'), value: props.marketLabel },
  {
    label: t('market.publishedAt'),
    value: props.version.publishedAt
      && new Intl.DateTimeFormat(interfaceLanguage.value || undefined, { dateStyle: 'medium' }).format(new Date(props.version.publishedAt)),
  },
].filter(({ value }) => value))

const inProject = computed(() => Boolean(props.project?.fingerprints.includes(props.version.fingerprint)))
/** 装进去是多一份，不会替换旧的，所以先告诉用户项目里已经有哪一版。 */
const otherVersions = computed(() => (inProject.value ? '' : props.project?.coordinates
  .filter(coordinate => coordinate.startsWith(`${props.package.identity}@`))
  .map(coordinate => coordinate.slice(props.package.identity.length + 1)).join(', ')))
const downloadLabel = computed(() => (props.progress !== null
  ? t('market.downloadProgress', { percent: Math.min(100, Math.round(props.progress * 100)) })
  : t(props.stored ? 'market.downloaded' : 'market.download')))
</script>

<style scoped>
.market-details__back { align-self: flex-start; }

.market-details__hero {
  display: flex;
  flex-wrap: wrap;
  gap: var(--oc-space-lg);
}

.market-details__cover {
  flex: none;
  width: calc(var(--oc-album-tile-min-width) * 2);
  height: calc(var(--oc-album-tile-min-width) * 2);
  overflow: hidden;
  border-radius: var(--oc-radius-surface);
  background: var(--oc-bg-block);
}

.market-details__intro {
  display: flex;
  min-width: min(100%, var(--oc-album-card-min-width) * 2);
  flex: 1 1 0;
  flex-direction: column;
  gap: var(--oc-space-sm);
}

.market-details__wrap { overflow-wrap: anywhere; }

.market-details__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--oc-space-sm);
  margin-top: auto;
  padding-top: var(--oc-space-sm);
}

.market-details__version { flex: 0 1 var(--oc-album-card-min-width); }

.market-details__facts {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(var(--oc-album-tile-min-width), 1fr));
  gap: var(--oc-space-md);
  padding: var(--oc-space-md) 0;
  border-block: var(--oc-border-width) solid var(--oc-border-muted);
}

.market-details__fact {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: var(--oc-space-2xs);
}

.market-details__verified {
  display: inline-flex;
  align-items: center;
  gap: var(--oc-space-2xs);
}

.market-details__contents {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, var(--oc-album-card-min-width)), 1fr));
  gap: var(--oc-space-sm);
  margin-top: var(--oc-space-sm);
  list-style: none;
}

.market-details__count { flex: none; }

.market-details__item {
  display: flex;
  min-width: 0;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--oc-space-sm);
  padding: var(--oc-space-sm) var(--oc-space-md);
  border-radius: var(--oc-radius-control);
  background: var(--oc-bg-block);
}
</style>
