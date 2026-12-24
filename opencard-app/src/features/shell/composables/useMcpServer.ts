/** 按设置开关 MCP 服务器，并把应用能力交给它。 */
import { onUnmounted, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { isTauri } from '@tauri-apps/api/core'
import { describeError } from '../../../shared/model/error'
import { useAppStateStore } from '../../app-state/store/appStateStore'
import { createMcpServer } from '../../mcp/mcpServer'
import { notifyError } from '../../notifications/titlebarNotices'
import { useAppSettingsStore } from '../../settings/store/appSettingsStore'
import { useProjectStore } from '../../workspace/store/projectStore'
import type { createWorkbenchPage } from './createWorkbenchPage'
import type { useAppProjectLifecycle } from './useAppProjectLifecycle'
import { useShellNavigation } from './useShellNavigation'

export function useMcpServer({ workbench, lifecycle, onExportProfilesChange }: {
  workbench: ReturnType<typeof createWorkbenchPage>
  lifecycle: ReturnType<typeof useAppProjectLifecycle>
  onExportProfilesChange: () => void
}): void {
  if (!isTauri()) return
  const { t } = useI18n()
  const { settings, isReady } = useAppSettingsStore()
  const appState = useAppStateStore()
  const navigation = useShellNavigation()
  const server = createMcpServer({
    project: useProjectStore(),
    sessions: workbench.sessions,
    recentProjects: () => appState.state.value.projects.recent,
    activateProject: lifecycle.activateProject,
    showFile: async (path) => {
      await workbench.open(path)
      navigation.showPrimarySpace('workbench')
    },
    remapSessionPaths: workbench.remapSessionPaths,
    closeSessionsByPath: workbench.closeSessionsByPath,
    exports: { ...workbench.projectExport, isRunning: workbench.projectExport.running, profilesChanged: onExportProfilesChange },
  })
  watch(() => isReady.value && settings.value.shell.mcpEnabled, (enabled, wasEnabled) => {
    if (!enabled && !wasEnabled) return
    server.setEnabled(enabled).catch((error: unknown) => notifyError(t('settings.mcp.startFailed', { reason: describeError(error) })))
  }, { immediate: true })
  onUnmounted(() => server.dispose())
}
