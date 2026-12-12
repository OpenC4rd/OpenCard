<template>
  <section class="create-project" :aria-label="t('projectTemplates.title')">
    <div class="create-project__cover" aria-hidden="true">
      <Transition name="create-project-cover">
        <img v-if="activeCoverSrc" :key="activeCoverSrc" class="create-project__cover-image" :src="activeCoverSrc" alt="" />
      </Transition>
      <div class="create-project__cover-scrim" />
    </div>
    <div class="create-project__body">
      <section class="create-project__catalog" :aria-label="t('projectTemplates.catalogLabel')">
        <div class="create-project__catalog-content">
          <OcText v-if="store.isLoading.value" as="p" size="sm" tone="muted">
            {{ t('projectTemplates.status.loading') }}
          </OcText>
          <OcPanel v-else-if="selectedTemplate" as="article" class="create-project__details" gap="3" padding="none" tone="transparent" border="none" radius="none">
            <OcPanel gap="1" padding="none" tone="transparent" border="none" radius="none">
              <div class="create-project__template-title">
                <OcText as="strong" size="lg" bold>{{ localizedTemplateName(selectedTemplate) }}</OcText>
                <OcText size="xs" tone="muted">{{ t(`projectTemplates.sources.${selectedTemplate.source}`) }}</OcText>
              </div>
              <OcText size="sm" tone="subtle">{{ localizedTemplateDescription(selectedTemplate) || t('projectTemplates.status.noDescription') }}</OcText>
            </OcPanel>
            <div v-if="attachedResourcePackages.length" class="create-project__packages">
              <OcText size="sm" tone="muted">{{ t('projectTemplates.fields.resourcePackages') }}</OcText>
              <ul class="create-project__resource-package-list">
                <OcText v-for="pack in attachedResourcePackages" :key="pack.path" as="li" size="sm" truncate>{{ pack.title }}</OcText>
              </ul>
            </div>
          </OcPanel>
          <OcText v-else as="p" size="sm" tone="muted">{{ t('projectTemplates.status.selectTemplate') }}</OcText>
        </div>
      </section>
      <OcCard class="create-project__card" fill variant="glass" :title="t('projectTemplates.formTitle')">
        <form class="create-project__form" @submit.prevent="createProject">
          <fieldset class="create-project__fields" :disabled="isBusy">
            <OcPanel as="label" data-oc-tutorial="create-project.name" gap="2" padding="none" tone="transparent" border="none" radius="none">
              <OcText size="sm">{{ t('projectTemplates.fields.projectName') }}</OcText>
              <OcFieldFrame full-width :invalid="projectNameError">
                <OcFieldInput variant="plain" full-width :value="projectName" :maxlength="80"
                  :aria-label="t('projectTemplates.fields.projectName')" :aria-invalid="projectNameError || undefined"
                  @input="projectName = ($event.target as HTMLInputElement).value" />
              </OcFieldFrame>
              <OcText v-if="projectNameError" as="small" size="sm" tone="danger">{{ t('projectTemplates.errors.invalidProjectName') }}</OcText>
            </OcPanel>
            <OcPanel as="label" data-oc-tutorial="create-project.location" gap="2" padding="none" tone="transparent" border="none" radius="none">
              <OcText size="sm">{{ t('projectTemplates.fields.location') }}</OcText>
              <div class="create-project__path-field">
                <OcFieldFrame full-width readonly>
                  <OcFieldInput variant="plain" full-width mono readonly :value="parentPath" :aria-label="t('projectTemplates.fields.location')" />
                </OcFieldFrame>
                <OcButton type="button" size="md" variant="outline" icon="mdiFolderOpenOutline" :disabled="isBusy" @click="chooseParentDirectory">
                  {{ t('projectTemplates.actions.browse') }}
                </OcButton>
              </div>
            </OcPanel>
            <OcPanel gap="2" padding="none" tone="transparent" border="none" radius="none">
              <OcText size="sm">{{ t('projectTemplates.fields.target') }}</OcText>
              <OcText class="create-project__target" size="sm" tone="muted" :mono="Boolean(targetPreview)">{{ targetPreview || t('projectTemplates.status.chooseLocation') }}</OcText>
            </OcPanel>
          </fieldset>
          <OcButton class="create-project__submit" data-oc-tutorial="create-project.submit" type="submit" block size="lg" variant="solid"
            icon="mdiFolderPlusOutline" :disabled="!canCreate">
            {{ isCreating ? t('projectTemplates.status.creating') : t('projectTemplates.actions.create') }}
          </OcButton>
        </form>
      </OcCard>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import OcButton from '../../../components/base/OcButton.vue'
import OcPanel from '../../../components/base/OcPanel.vue'
import OcText from '../../../components/base/OcText.vue'
import OcFieldFrame from '../../../components/base/OcFieldFrame.vue'
import OcFieldInput from '../../../components/base/OcFieldInput.vue'
import OcCard from '../../../components/standard/OcCard.vue'
import type { StoredResourcePackage } from '../../workspace/model/storedResourcePackage'
import type { createProjectForm } from '../composables/createProjectForm'

const props = defineProps<{ model: ReturnType<typeof createProjectForm>; attachedResourcePackages: readonly StoredResourcePackage[] }>()
const { t } = useI18n()
const {
  store, projectName, parentPath, isCreating, selectedTemplate, localizedTemplateName, localizedTemplateDescription,
  selectedCoverSources, projectNameError, isBusy, targetPreview, canCreate, chooseParentDirectory, createProject,
} = props.model
const coverSlideIndex = ref(0)
const activeCoverSrc = computed(() => selectedCoverSources.value[coverSlideIndex.value] ?? '')
let coverSlideTimer: ReturnType<typeof setInterval> | null = null
function stopCoverSlideshow(): void {
  if (coverSlideTimer !== null) clearInterval(coverSlideTimer)
  coverSlideTimer = null
}
watch(selectedCoverSources, sources => {
  stopCoverSlideshow()
  coverSlideIndex.value = 0
  if (sources.length > 1) coverSlideTimer = setInterval(() => {
    coverSlideIndex.value = (coverSlideIndex.value + 1) % sources.length
  }, 4500)
}, { immediate: true })
onBeforeUnmount(stopCoverSlideshow)
</script>

<style scoped>
.create-project {
  position: relative;
  isolation: isolate;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  container-type: inline-size;
  background: var(--oc-bg-raised);
  color: var(--oc-fg-default);
}

/* 封面铺满整页，透在右侧玻璃卡片后面。 */
.create-project__cover {
  position: absolute;
  z-index: 0;
  inset: 0;
  pointer-events: none;
}

.create-project__cover-image {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  opacity: 0.38;
}

.create-project__cover-scrim {
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, transparent, var(--oc-bg-raised));
}

.create-project-cover-enter-active,
.create-project-cover-leave-active {
  transition: opacity var(--oc-duration-layout) var(--oc-ease);
}

.create-project__cover-image.create-project-cover-enter-from,
.create-project__cover-image.create-project-cover-leave-to {
  opacity: 0;
}

/* 卡片四周的空隙与其他页的悬浮面板同档。 */
.create-project__body {
  position: relative;
  z-index: 1;
  box-sizing: border-box;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(320px, 400px);
  height: 100%;
  min-height: 0;
  padding: var(--oc-space-xs);
}

.create-project__catalog {
  min-width: 0;
  min-height: 0;
  padding: var(--oc-space-lg);
}

.create-project__catalog-content {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  overflow-y: auto;
}

.create-project__details {
  margin-top: auto;
}

.create-project__template-title {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: var(--oc-space-xs);
  overflow-wrap: anywhere;
}

.create-project__packages {
  display: flex;
  align-items: center;
  gap: var(--oc-space-sm);
}

.create-project__resource-package-list {
  display: flex;
  flex-wrap: wrap;
  gap: var(--oc-space-2xs);
  min-width: 0;
  margin: 0;
  padding: 0;
  list-style: none;
}

.create-project__resource-package-list > li {
  min-width: 0;
  max-width: 100%;
  padding-inline: var(--oc-space-xs);
  border-radius: var(--oc-radius-control);
  background-image: var(--oc-overlay-hover);
  line-height: var(--oc-size-sm);
}

/* 字段自己滚动，创建按钮固定在卡片底部，与导出页一致。 */
.create-project__form {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  gap: var(--oc-space-md);
}

.create-project__fields {
  flex: 1 1 auto;
  display: grid;
  align-content: start;
  gap: var(--oc-space-lg);
  min-width: 0;
  min-height: 0;
  margin: 0;
  padding: 0;
  border: 0;
  overflow-y: auto;
}

.create-project__submit {
  flex: none;
}

.create-project__path-field {
  display: flex;
  align-items: center;
  gap: var(--oc-space-xs);
}

.create-project__path-field > .oc-field-frame {
  flex: 1 1 0;
}

.create-project__path-field > .oc-button {
  flex-shrink: 0;
}

.create-project__target {
  overflow-wrap: anywhere;
}

@container (max-width: 720px) {
  .create-project__body {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto minmax(0, 1fr);
  }
}
</style>
