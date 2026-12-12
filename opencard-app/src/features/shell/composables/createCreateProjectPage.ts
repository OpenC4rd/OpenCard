import { computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { createProjectForm } from '../../project-templates/composables/createProjectForm'
import CreateProjectPageContent from '../../project-templates/components/CreateProjectPageContent.vue'
import type { CreatedProject, ProjectTemplateKey } from '../../project-templates/model/projectTemplate'
import { useProjectStore } from '../../workspace/store/projectStore'
import { requestConfirmation } from '../services/appConfirmation'
import type { SpacePage } from '../spacePage'
import type { useAppProjectLifecycle } from './useAppProjectLifecycle'
import { useShellNavigation } from './useShellNavigation'
import { useCreateProjectPageState } from './useCreateProjectPageState'
import { useTutorialStore } from '../../tutorials/tutorialStore'
import { useAppSettingsStore } from '../../settings/store/appSettingsStore'
import { notifySuccess } from '../../notifications/titlebarNotices'

export function createCreateProjectPage(lifecycle: ReturnType<typeof useAppProjectLifecycle>) {
  const { t } = useI18n()
  const { isCreateProject, returnFromFlow } = useShellNavigation()
  const tutorial = useTutorialStore()
  const settings = useAppSettingsStore()
  watch(isCreateProject, entered => {
    if (entered) tutorial.completeStep('overview', 'new-project')
  }, { immediate: true })
  watch(() => isCreateProject.value && settings.isReady.value && !tutorial.session.value
    && !settings.settings.value.tutorials.seen.includes('welcome'), ready => {
    if (ready) tutorial.start('welcome')
  }, { immediate: true })
  const feature = useCreateProjectPageState({
    projectStore: useProjectStore(), isCreateProjectMode: isCreateProject, isActivatingProject: lifecycle.isActivating,
    requestConfirmation, enterCreateProject: lifecycle.enterCreateProject,
    onTemplateImport: () => form.beginImport(),
  })
  async function created(project: CreatedProject): Promise<boolean> {
    if (!await lifecycle.activateCreatedProject(project)) return false
    await feature.installAttachedResourcePackages()
    return true
  }
  // 新建项目引导要求选中「新手教程」模板才进入下一步。
  watch(() => feature.selectedTemplateKey.value === 'builtin:tutorial' && tutorial.session.value?.step.id === 'template',
    chosen => { if (chosen) tutorial.completeStep('welcome', 'template') }, { immediate: true })
  const form = createProjectForm({
    selectedKey: feature.selectedTemplateKey, externalBusy: lifecycle.isActivating, onCreated: created,
    onBusy: busy => { feature.isCreateProjectOperationBusy.value = busy },
  })
  const model = { ...form, async createProject(): Promise<boolean> {
    if (!form.canCreate.value) return false
    const run = tutorial.session.value?.run
    tutorial.completeStep('welcome', 'overview', run)
    tutorial.completeStep('welcome', 'template', run)
    tutorial.completeStep('welcome', 'packages', run)
    tutorial.completeStep('welcome', 'name', run)
    tutorial.completeStep('welcome', 'location', run)
    const created = await form.createProject()
    if (created && run !== undefined && tutorial.completeStep('welcome', 'create-project', run)) {
      notifySuccess(t('tutorial.createProject.completed'))
    }
    return created
  } }
  const page: SpacePage = {
    key: 'create-project', content: CreateProjectPageContent,
    contentProps: computed(() => ({
      model, attachedResourcePackages: feature.attachedResourcePackages.value,
    })),
    sidebar: computed(() => feature.section.value.map(group => ({ ...group, onAction: returnFromFlow,
      lists: group.lists.map(list => ({ ...list, onAction: key => feature.handleListAction(list.key, key) })),
    }))),
    sidebarLayout: { persistenceKey: computed(() => ''), expandOnNarrowViewport: true },
    header: computed(() => ({ title: t('projectTemplates.title'), titleLoading: false, actions: [] })),
  }
  function reset(): void {
    feature.selectedTemplateKey.value = feature.templateStore.templates.value[0]?.key ?? null
    feature.attachedResourcePackagePaths.value = []
    feature.selectedResourcePackageKeys.value = []
    form.reset()
  }
  return { page, reset, busy: feature.isProjectTemplateBusy, importDroppedResourcePackage: feature.importDroppedResourcePackage,
    selectTemplate: (key: ProjectTemplateKey) => { feature.selectedTemplateKey.value = key } }
}
