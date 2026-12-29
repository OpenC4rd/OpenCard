<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import type { Component } from 'vue'
import OcIcon from '../../../components/base/OcIcon.vue'
import OcButton from '../../../components/base/OcButton.vue'
import type { ProjectNewEntryKind } from '../shellSidebarConfig'
import type { StartOverview } from '../composables/useWorkbenchStart'
import WorkbenchStart from './WorkbenchStart.vue'

defineOptions({ name: 'WorkbenchPageContent' })

const props = withDefaults(defineProps<{
  hasActiveEditor: boolean
  hasProject?: boolean
  editor?: { component: Component | null; key: string; props: Record<string, unknown>; capture: (value: unknown) => void }
  projectName?: string
  /** 没有打开编辑器时显示的项目概览；还没准备好时是 null。 */
  startOverview?: StartOverview | null
}>(), { hasProject: true, projectName: '', startOverview: null })

const emit = defineEmits<{
  'open-project': []
  'open-card': [path: string, card?: string]
  'open-file': [path: string]
  'create-file': [kind: ProjectNewEntryKind]
  'forget-file': [path: string]
}>()

const { t } = useI18n()
</script>

<template>
  <div v-if="props.hasActiveEditor" class="workbench-content__editor-stage">
    <Transition name="shell-editor-fade" mode="out-in">
      <component v-if="props.editor" :is="props.editor.component" :key="props.editor.key"
        :ref="props.editor.capture" v-bind="props.editor.props" />
    </Transition>
  </div>
  <WorkbenchStart v-else-if="props.hasProject" :project-name="props.projectName" :overview="props.startOverview"
    @open-card="(path, card) => emit('open-card', path, card)" @open-file="emit('open-file', $event)"
    @create-file="emit('create-file', $event)" @forget-file="emit('forget-file', $event)" />
  <section v-else class="page-empty-state" :aria-label="t('app.workbenchEmpty.title')">
    <OcIcon class="page-empty-state__icon" name="mdiFolderOpenOutline" size="lg" />
    <h1>{{ t('app.workbenchEmpty.title') }}</h1>
    <p>{{ t('app.workbenchEmpty.subtitle') }}</p>
    <OcButton icon="mdiFolderOpenOutline" variant="outline" size="lg" @click="emit('open-project')">
      {{ t('sidebar.openProject') }}
    </OcButton>
  </section>
</template>

<style scoped>
.workbench-content__editor-stage {
  position: relative;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  /* 编辑器舞台自己收圆角：调用方要的那圈角曾经挂在一层多余的 OcPanel 上，现在归这个盒子所有。 */
  border-radius: var(--oc-radius-surface);
  overflow: hidden;
}

.page-empty-state {
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--oc-space-xs);
  padding: var(--oc-space-lg);
  color: var(--oc-fg-default);
  text-align: center;
}

.page-empty-state__icon {
  margin-bottom: var(--oc-space-xs);
  color: var(--oc-fg-subtle);
}

.page-empty-state h1,
.page-empty-state p {
  margin: 0;
}

.page-empty-state h1 {
  font-size: var(--oc-text-lg);
  font-weight: var(--font-weight-ui-title);
}

.page-empty-state p {
  max-width: 360px;
  color: var(--oc-fg-subtle);
  font-size: var(--oc-text-base);
  line-height: 1.5;
}
</style>
