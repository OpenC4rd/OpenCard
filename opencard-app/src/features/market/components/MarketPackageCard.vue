<!-- 业务 集市货架上的一个素材包：封面、名字、一句话介绍和里面有什么。 -->
<template>
  <button type="button" class="market-card">
    <span class="market-card__cover"><OcCover :visual="cover" size="display" /></span>
    <span class="market-card__body">
      <span class="market-card__title">
        <OcText bold truncate>{{ version.title }}</OcText>
        <span v-for="badge in badges" :key="badge.icon" class="market-card__badge" role="img" :aria-label="badge.label"
          :data-tooltip="badge.label"><OcIcon :name="badge.icon!" :tone="badge.tone" size="sm" /></span>
      </span>
      <OcText size="sm" tone="muted" truncate>{{ package.identity }}</OcText>
      <OcText size="sm" class="market-card__description">{{ version.description }}</OcText>
      <span class="market-card__contents">
        <OcText v-for="item in contents" :key="item" size="sm" tone="muted">{{ item }}</OcText>
      </span>
    </span>
  </button>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import OcIcon from '../../../components/base/OcIcon.vue'
import OcText from '../../../components/base/OcText.vue'
import OcCover from '../../../components/standard/OcCover.vue'
import type { OcNodeBadge } from '../../../shared/ui/node/node.types'
import { packageCover, type MarketPackage } from '../model/marketIndex'

defineOptions({ name: 'MarketPackageCard' })

const props = defineProps<{ package: MarketPackage; badges: readonly OcNodeBadge[] }>()
const { t } = useI18n()

const version = computed(() => props.package.latest)
const cover = computed(() => packageCover(version.value))
const contents = computed(() => {
  const icons = version.value.iconSeries.reduce((total, { count }) => total + count, 0)
  return [
    version.value.version,
    ...(icons ? [t('packageManifest.iconCount', { count: icons })] : []),
    ...(version.value.fonts.length ? [t('market.fontCount', version.value.fonts.length)] : []),
  ]
})
</script>

<style scoped>
.market-card {
  display: flex;
  width: 100%;
  gap: var(--oc-space-md);
  padding: var(--oc-space-md);
  border: var(--oc-border-width) solid var(--oc-border-muted);
  border-radius: var(--oc-radius-surface);
  background: var(--oc-bg-block);
  color: inherit;
  cursor: pointer;
  font: inherit;
  text-align: start;
  transition: border-color var(--oc-duration-quick) var(--oc-ease), background-color var(--oc-duration-quick) var(--oc-ease);
}

.market-card:hover {
  border-color: var(--oc-border-strong);
  background: var(--oc-bg-raised);
}

.market-card:focus-visible {
  outline: none;
  box-shadow: var(--oc-focus-ring);
}

.market-card__cover {
  flex: none;
  width: var(--oc-album-tile-min-width);
  height: var(--oc-album-tile-min-width);
  overflow: hidden;
  border-radius: var(--oc-radius-control);
  background: var(--oc-bg-base);
}

.market-card__body {
  display: flex;
  min-width: 0;
  flex: 1 1 auto;
  flex-direction: column;
  gap: var(--oc-space-2xs);
}

.market-card__title {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: var(--oc-space-2xs);
}

.market-card__contents { display: flex; gap: var(--oc-space-md); }

.market-card__badge { display: inline-flex; flex: none; }

/* 占住剩下的高度，没有介绍时最后一行也对齐。 */
.market-card__description {
  display: -webkit-box;
  flex: 1 1 auto;
  overflow: hidden;
  overflow-wrap: anywhere;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
</style>
