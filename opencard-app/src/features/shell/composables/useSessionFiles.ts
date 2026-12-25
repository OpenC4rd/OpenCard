/** 打开着的文件和磁盘保持一致：定时保存自己的改动，跟上别处的改动。 */
import { onUnmounted, watch, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { isSameOrDescendantPath, normalizePath } from '../../../shared/model/filePath'
import type { EditorSession } from '../../editor-runtime/session/editorSession'
import { notifyError, notifySuccess, notifyWarning } from '../../notifications/titlebarNotices'
import { useAppSettingsStore } from '../../settings/store/appSettingsStore'
import { useProjectStore } from '../../workspace/store/projectStore'

export function useSessionFiles(sessions: Readonly<Ref<readonly EditorSession[]>>): void {
  const { t } = useI18n()
  const { settings } = useAppSettingsStore()

  async function autoSave(): Promise<void> {
    // 别处也改过的文件等用户自己决定，不能替他盖掉
    const pending = sessions.value.filter(({ state }) => state.isDirty && state.path && !state.changedOnDisk)
    try {
      const names = await Promise.all(pending.map(async session => await session.save() === 'saved' ? session.state.name : null))
      for (const name of names) if (name !== null) notifySuccess(t('app.notifications.saved', { name }), 'mdiContentSaveOutline')
    } catch (error) { notifyError(error instanceof Error ? error.message : t('app.notifications.autoSaveFailed')) }
  }
  let timer: number | undefined
  watch(() => [settings.value.workspace.autoSave, settings.value.workspace.autoSaveIntervalSeconds] as const, ([enabled, seconds]) => {
    window.clearInterval(timer)
    if (enabled) timer = window.setInterval(() => { void autoSave() }, seconds * 1000)
  }, { immediate: true })

  async function reload(session: EditorSession): Promise<void> {
    const known = session.state.changedOnDisk
    await session.reloadFromDisk()
    if (session.state.changedOnDisk && !known) notifyWarning(t('app.notifications.changedOnDisk', { name: session.state.name }))
  }
  watch(useProjectStore().fileChanges, (changes) => {
    for (const session of sessions.value) {
      const path = session.state.path
      // 有的编辑器打开的是一个文件夹，里面的文件变了也算
      if (path && changes.some(change => isSameOrDescendantPath(normalizePath(change.path), path))) void reload(session)
    }
  }, { flush: 'sync' })
  // 自己的改动撤销掉之后就没有冲突了
  watch(() => sessions.value.filter(({ state }) => state.changedOnDisk && !state.isDirty), (resolved) => {
    for (const session of resolved) void reload(session)
  })
  // 项目外的文件和不报变动的磁盘没有监听，回到窗口时补看一次
  const reloadAll = () => { for (const session of sessions.value) void reload(session) }
  window.addEventListener('focus', reloadAll)
  onUnmounted(() => { window.clearInterval(timer); window.removeEventListener('focus', reloadAll) })
}
