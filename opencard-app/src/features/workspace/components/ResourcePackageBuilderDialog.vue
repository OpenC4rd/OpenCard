<template>
  <OcDialog :open="open" :title="t('resourcePackage.builderTitle')" as="form" size="xl"
    height-mode="fixed" height="workspace" :padded="false" :scrollable="false"
    :dismissible="!busy" :close-on-backdrop="!busy" :aria-busy="busy"
    @request-close="close" @submit.prevent="build">
    <div class="resource-package-builder" :inert="busy ? true : undefined">
      <div class="resource-package-builder__workspace">
        <section class="resource-package-builder__selection" aria-labelledby="resource-package-selection-title">
          <div class="resource-package-builder__section-heading">
            <div>
              <OcText id="resource-package-selection-title" as="h3" size="sm">{{ t('resourcePackage.contents') }}</OcText>
              <OcText size="xs" tone="muted">{{ t('resourcePackage.contentsDescription') }}</OcText>
            </div>
          </div>
          <OcPanel fill padding="none" overflow="auto">
            <OcTree v-if="treeData.rootKeys.length" fill :data="treeData"
              :expanded-keys="expandedKeys" :virtualized="true" selection-mode="none" action-visibility="always"
              :aria-label="t('resourcePackage.contents')"
              @expansion-change="handleTreeExpansionChange" @action="handleTreeAction" />
            <OcEmpty v-else tone="muted" inset="comfortable">{{ t('resourcePackage.noCandidates') }}</OcEmpty>
          </OcPanel>
        </section>

        <aside class="resource-package-builder__summary" aria-labelledby="resource-package-summary-title">
          <div class="resource-package-builder__section-heading">
            <div>
              <OcText id="resource-package-summary-title" as="h3" size="sm">{{ t('resourcePackage.packagePreview') }}</OcText>
              <OcText size="xs" tone="muted">{{ t('resourcePackage.packagePreviewDescription') }}</OcText>
            </div>
            <OcIcon name="mdiPackageVariantClosed" size="lg" tone="file-opencard" />
          </div>
          <div class="resource-package-builder__fields">
            <label>
              <OcText as="span" size="sm">{{ t('resourcePackage.name') }}</OcText>
              <OcFieldInput variant="underline" full-width autofocus :value="name" :disabled="busy"
                @input="name = ($event.target as HTMLInputElement).value" />
            </label>
            <label>
              <OcText as="span" size="sm">{{ t('resourcePackage.displayName') }}</OcText>
              <OcFieldInput variant="underline" full-width :value="displayName" :disabled="busy"
                @input="displayName = ($event.target as HTMLInputElement).value" />
            </label>
            <label>
              <OcText as="span" size="sm">{{ t('resourcePackage.author') }}</OcText>
              <OcFieldInput variant="underline" full-width mono :value="author" :disabled="busy"
                @input="author = ($event.target as HTMLInputElement).value" />
            </label>
            <label>
              <OcText as="span" size="sm">{{ t('resourcePackage.version') }}</OcText>
              <OcFieldInput variant="underline" full-width mono :value="version" :disabled="busy"
                @input="version = ($event.target as HTMLInputElement).value" />
            </label>
            <label>
              <OcText as="span" size="sm">{{ t('resourcePackage.description') }}</OcText>
              <OcFieldInput as="textarea" variant="underline" full-width resize="vertical" rows="3"
                :maxlength="MAX_PACKAGE_DESCRIPTION_LENGTH" :value="description" :disabled="busy"
                @input="description = ($event.target as HTMLTextAreaElement).value" />
            </label>
            <label>
              <OcText as="span" size="sm">{{ t('resourcePackage.license') }}</OcText>
              <ResourcePackageLicenseField v-model="license" />
            </label>
            <label class="resource-package-builder__cover">
              <OcText as="span" size="sm">{{ t('resourcePackage.cover') }}</OcText>
              <OcFieldInput variant="underline" full-width mono readonly
                :value="projectCover?.relativePath ?? t('resourcePackage.coverNone')" :disabled="busy" />
            </label>
          </div>
          <div v-if="contentSummary.length" class="resource-package-builder__contents">
            <OcText v-for="row in contentSummary" :key="row.label" as="div" size="xs">
              <span class="resource-package-builder__contents-label">{{ row.label }}</span>
              <span class="resource-package-builder__contents-value">{{ row.value }}</span>
            </OcText>
          </div>
          <OcText v-if="!packageCoordinate" class="resource-package-builder__contents" size="xs" tone="muted">
            {{ t('resourcePackage.identityHint') }}
          </OcText>
          <OcText v-if="errorText" class="resource-package-builder__error" tone="danger" role="alert">{{ errorText }}</OcText>
        </aside>
      </div>
    </div>
    <template #footer>
      <OcButton type="button" :disabled="busy" @click="close">{{ t('resourcePackage.cancel') }}</OcButton>
      <OcButton type="submit" variant="solid" icon="mdiPackageVariantClosed" :disabled="busy || buildTaskBusy || !canBuild">
        {{ busy ? t('resourcePackage.building') : t('resourcePackage.build') }}
      </OcButton>
    </template>
  </OcDialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import OcButton from '../../../components/base/OcButton.vue'
import OcEmpty from '../../../components/base/OcEmpty.vue'
import OcFieldInput from '../../../components/base/OcFieldInput.vue'
import OcIcon from '../../../components/base/OcIcon.vue'
import OcPanel from '../../../components/base/OcPanel.vue'
import OcText from '../../../components/base/OcText.vue'
import OcDialog from '../../../components/standard/OcDialog.vue'
import OcTree from '../../../components/standard/OcTree.vue'
import ResourcePackageLicenseField from './ResourcePackageLicenseField.vue'
import { MAX_PACKAGE_DESCRIPTION_LENGTH, normalizePackageDescription } from '../model/resourcePackage'
import { formatPackageCoordinate, parsePackageCoordinate } from '../model/packageCoordinate'
import { toKeySlug } from '../../../shared/model/keySlug'
import type { ProjectPackageBuilderState } from '../../app-state/model/appState'
import { findProjectWorkspaceState, updateProjectWorkspaceState, type ProjectWorkspaceStateRead } from '../../app-state/model/workspaceState'
import { useAppStateStore } from '../../app-state/store/appStateStore'
import { useResourcePackageSelection } from '../composables/useResourcePackageSelection'
import { buildResourcePackageFromProject } from '../services/buildResourcePackage'
import { fileSystemService } from '../services/fileSystemService'
import { readProjectCover } from '../services/projectCoverService'
import type { ProjectCover } from '../model/projectCover'
import { useProjectStore } from '../store/projectStore'
import { packageScopeRoots } from '../services/projectResourceEnvironment'
import { notifyError, notifySuccess } from '../../notifications/titlebarNotices'
import { useShellProgressTasks } from '../../shell/composables/useShellProgressTasks'
import { listen } from '@tauri-apps/api/event'

/** Rust 侧打包时按文件回报的事件名，与 resource_package_builder.rs 保持一致。 */
const PACKAGE_BUILD_PROGRESS_EVENT = 'resource-package-build-progress'

const props = defineProps<{ open: boolean, projectRootPath: string, projectName: string, entries: readonly string[] }>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()
const projectStore = useProjectStore()
const appStateStore = useAppStateStore()
const name = ref('')
const displayName = ref('')
const author = ref('')
const version = ref('1.0.0')
const description = ref('')
const license = ref('')
const {
  selectedFamilyKeys, selectedCompositionKeys, selectedIconSeriesKeys, selectedOtherPaths, selectedCount,
  treeData, expandedKeys, restore, handleTreeExpansionChange, handleTreeAction,
} = useResourcePackageSelection(props)
const busy = ref(false)
const errorText = ref('')
const projectCover = ref<ProjectCover | null>(null)

const { tasks, setTask, removeTask } = useShellProgressTasks()
const PACKAGE_BUILD_TASK_KEY = 'resource-package-build'
/**
 * A running build owns the global progress bar. Reopening the builder while one is in flight must not
 * let a second build reuse that key, so the submit is held until the first one settles.
 */
const buildTaskBusy = computed(() => tasks.value.some(task => task.key === PACKAGE_BUILD_TASK_KEY))

/** Everything the background build needs, captured before the dialog closes. */
type PackageBuildRequest = {
  outputPath: string
  author: string
  name: string
  title: string
  version: string
  description: string
  license: string
  familyKeys: readonly string[]
  compositionKeys: readonly string[]
  iconSeriesKeys: readonly string[]
  otherPaths: readonly string[]
}

const packageCoordinate = computed(() => {
  const parsed = parsePackageCoordinate(`${author.value.trim()}/${name.value.trim()}@${version.value.trim()}`)
  return parsed ? formatPackageCoordinate(parsed) : ''
})
const canBuild = computed(() => Boolean(packageCoordinate.value && selectedCount.value > 0))

/** 包摘要只列数量：具体带了哪些在左边那棵树里看得见。 */
const contentSummary = computed<readonly { label: string, value: string }[]>(() => [
  { label: t('resourcePackage.projectFonts'), count: selectedFamilyKeys.value.size },
  { label: t('resourcePackage.fontCompositions'), count: selectedCompositionKeys.value.size },
  { label: t('resourcePackage.icons'), count: selectedIconSeriesKeys.value.size },
  { label: t('resourcePackage.otherFiles'), count: selectedOtherPaths.value.size },
].filter(row => row.count > 0).map(row => ({ label: row.label, value: String(row.count) })))

watch(() => props.open, open => {
  if (!open) return
  const cached = packageBuilderCache()
  name.value = cached?.name || props.projectName
  displayName.value = cached?.title || name.value
  // 作者默认取项目作者，不再和设置里的作者 ID 联动。
  author.value = cached?.author || projectStore.projectProfile.value?.author || ''
  version.value = cached?.version || '1.0.0'
  // 上次特意清空的描述要保持空着，所以只有没记过才取项目描述。
  description.value = normalizePackageDescription(cached?.description ?? projectStore.projectProfile.value?.description)
  license.value = cached?.license ?? ''
  restore(cached)
  errorText.value = ''
  void refreshProjectCover()
}, { immediate: true })

/** 包封面自动沿用项目封面，这里只做只读展示。 */
async function refreshProjectCover(): Promise<void> {
  projectCover.value = await readProjectCover({
    fs: fileSystemService,
    projectRootPath: props.projectRootPath,
  })
}

function close(): void {
  if (!busy.value) emit('close')
}
function packageBuilderCache(): ProjectWorkspaceStateRead['packageBuilder'] {
  return findProjectWorkspaceState(
    appStateStore.state.value.projects.workspaces,
    props.projectRootPath,
  )?.packageBuilder
}

/**
 * Settles the build inputs and asks for the destination. Only the destination picker runs before the
 * handoff, so cancelling it returns the user to their selection; once a path is chosen the dialog
 * closes and the packing itself continues on the global progress bar.
 */
async function build(): Promise<void> {
  if (!canBuild.value || busy.value || buildTaskBusy.value) return
  busy.value = true
  errorText.value = ''
  let request: PackageBuildRequest | null = null
  try {
    const outputPath = await fileSystemService.pickSavePath({
      defaultPath: `${toKeySlug(name.value.trim(), 'package')}.ocpack`, fileTypeName: t('resourcePackage.fileType'),
      extensions: ['ocpack'], title: t('resourcePackage.buildTitle'),
    })
    rememberBuildInputs()
    if (!outputPath) return
    request = {
      outputPath,
      author: author.value.trim(),
      name: name.value.trim(),
      title: displayName.value.trim() || name.value.trim(),
      version: version.value.trim(),
      description: description.value.trim(),
      license: license.value.trim(),
      familyKeys: [...selectedFamilyKeys.value],
      compositionKeys: [...selectedCompositionKeys.value],
      iconSeriesKeys: [...selectedIconSeriesKeys.value],
      otherPaths: [...selectedOtherPaths.value],
    }
  } catch (cause) {
    errorText.value = cause instanceof Error ? cause.message : String(cause)
    return
  } finally {
    busy.value = false
  }
  if (!request) return
  emit('close')
  await runPackageBuild(request)
}

/**
 * Packs on the shell's global progress bar instead of freezing this dialog, so the workspace stays
 * usable and the outcome arrives as an instant message. The destination is already chosen, so the
 * dialog has nothing left to collect and can stay closed for the whole build.
 */
async function runPackageBuild(request: PackageBuildRequest): Promise<void> {
  setTask({
    key: PACKAGE_BUILD_TASK_KEY,
    title: t('resourcePackage.building'),
    progress: 0,
    cancellable: false,
  })
  // 打包在 Rust 侧按文件回报进度，这样进度条会走而不是一直停在 0。
  const unlisten = await listen<{ done: number, total: number }>(PACKAGE_BUILD_PROGRESS_EVENT, event => {
    if (event.payload.total <= 0) return
    setTask({
      key: PACKAGE_BUILD_TASK_KEY,
      title: t('resourcePackage.building'),
      progress: event.payload.done / event.payload.total,
      cancellable: false,
    })
  })
  try {
    const result = await buildResourcePackageFromProject({
      fs: fileSystemService, projectRootPath: props.projectRootPath,
      author: request.author,
      name: request.name,
      version: request.version,
      title: request.title,
      description: request.description,
      license: request.license,
      packageRoots: packageScopeRoots(projectStore.projectResourceEnvironment.value.packages),
      fontSelection: {
        familyKeys: request.familyKeys,
        compositionKeys: request.compositionKeys,
      },
      iconSelection: { seriesKeys: request.iconSeriesKeys },
      otherSelection: { paths: request.otherPaths },
      outputPath: request.outputPath,
    })
    const builtPath = result.outputPath ?? request.outputPath
    notifySuccess(t('resourcePackage.built', { name: builtPath.split(/[\\/]/).pop() ?? builtPath }))
  } catch (cause) {
    notifyError(cause instanceof Error ? cause.message : String(cause))
  } finally {
    unlisten()
    removeTask(PACKAGE_BUILD_TASK_KEY)
  }
}

function rememberBuildInputs(): void {
  const cache: ProjectPackageBuilderState = {
    name: name.value.trim(),
    title: displayName.value.trim(),
    author: author.value.trim(),
    version: version.value.trim(),
    description: description.value.trim(),
    license: license.value.trim(),
    fontFamilyKeys: [...selectedFamilyKeys.value],
    fontCompositionKeys: [...selectedCompositionKeys.value],
    iconSeriesKeys: [...selectedIconSeriesKeys.value],
    otherPaths: [...selectedOtherPaths.value],
    imagePaths: [],
  }
  appStateStore.updateProjects({
    workspaces: updateProjectWorkspaceState(
      appStateStore.state.value.projects.workspaces,
      props.projectRootPath,
      (current) => {
        current.packageBuilder = cache
        return current
      },
    ),
  })
}
</script>

<style scoped>
.resource-package-builder { display: grid; grid-template-rows: minmax(0, 1fr); height: 100%; min-width: 0; min-height: 0; background: var(--oc-bg-block); }
.resource-package-builder__fields { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr) minmax(8rem, 1fr); gap: var(--oc-space-sm); }
.resource-package-builder__fields label { display: grid; gap: var(--oc-space-2xs); min-width: 0; }
.resource-package-builder__workspace { display: grid; grid-template-columns: minmax(0, 1.6fr) minmax(18rem, .8fr); min-height: 0; }
.resource-package-builder__selection, .resource-package-builder__summary { min-width: 0; min-height: 0; overflow: hidden; }
.resource-package-builder__selection { display: grid; grid-template-rows: auto minmax(0, 1fr); border-right: var(--oc-border-width) solid var(--oc-border-muted); background: var(--oc-bg-base); }
.resource-package-builder__summary { overflow-y: auto; padding: var(--oc-space-lg); background: var(--oc-bg-block); }
.resource-package-builder__summary .resource-package-builder__fields { grid-template-columns: 1fr; margin-top: var(--oc-space-lg); }
.resource-package-builder__section-heading { display: flex; align-items: flex-start; gap: var(--oc-space-sm); padding: var(--oc-space-md) var(--oc-space-lg); border-bottom: var(--oc-border-width) solid var(--oc-border-muted); }
.resource-package-builder__section-heading > div { display: grid; gap: var(--oc-space-2xs); min-width: 0; }
.resource-package-builder__section-heading h3 { margin: 0; }
.resource-package-builder__error { margin-top: var(--oc-space-lg); }
.resource-package-builder__contents { display: grid; gap: var(--oc-space-xs); margin-top: var(--oc-space-lg); }
.resource-package-builder__contents > * { display: flex; justify-content: space-between; gap: var(--oc-space-sm); min-width: 0; }
.resource-package-builder__contents-label { color: var(--oc-fg-muted); }
.resource-package-builder__contents-value { min-width: 0; text-align: right; overflow-wrap: anywhere; }
@media (max-width: 760px) {
  .resource-package-builder__fields, .resource-package-builder__workspace { grid-template-columns: 1fr; }
  .resource-package-builder__workspace { overflow: auto; }
  .resource-package-builder__selection {
    min-height: 22rem;
    border-right: 0;
    border-bottom: var(--oc-border-width) solid var(--oc-border-muted);
  }
  /* 上下叠放时整块一起滚，摘要不再自己滚。 */
  .resource-package-builder__summary { min-height: auto; overflow: visible; }
}
</style>
