/** 牌桌上的选中和对它们做的事：画布、结构树和属性面板共用同一份选中，改动都从 `edit` 走。 */
import { shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ownEntry } from '../../entities/ocstate/ocstate'
import type { OcActionMenuEntry } from '../../shared/ui/action/action.types'
import { notifyWarning } from '../notifications/titlebarNotices'
import type { OcstateBoard, OcstateEdit } from './ocstateBoard'
import { commandMenu, commandOps, isAvailable, type OcstateCommand, type OcstateMode } from './ocstateCommands'
import type { SourceCommand, useObjectSources } from './useObjectSources'

export function useOcstateActions(
  { document, table, commit, objectFile, seat }: Pick<OcstateBoard, 'document' | 'table' | 'commit' | 'objectFile' | 'seat'>,
  sources: Pick<ReturnType<typeof useObjectSources>, 'menu' | 'run'>,
  mode: OcstateMode = 'edit',
) {
  const { t } = useI18n()
  const selected = shallowRef<readonly string[]>([])
  // 撤销或删除之后，不在了的不再算选中
  watch(document, (current) => {
    const left = selected.value.filter(id => ownEntry(current?.entities, id))
    if (left.length !== selected.value.length) selected.value = left
  })

  function edit(change: OcstateEdit): boolean {
    const result = commit(change)
    if (!result.ok) notifyWarning(t(`ocstateEditor.errors.${result.error}`, { name: result.name ?? '' }))
    return result.ok
  }

  /** 这些实物用到的物体文件夹，每个只列一次。 */
  const objectsOf = (ids: readonly string[]) =>
    [...new Set(ids.flatMap(id => objectFile(ownEntry(document.value?.entities, id)?.object) ?? []))]

  function run(command: OcstateCommand | SourceCommand, ids: readonly string[] = selected.value): void {
    if (command === 'refresh' || command === 'edit-source') return sources.run(command, objectsOf(ids))
    if (!document.value || !table.value || !isAvailable(command, mode)) return
    const ops = commandOps(command, document.value, table.value, ids, seat)
    if (ops.length) edit({ label: t(`ocstateEditor.commands.${command}`), ops })
  }

  return {
    selected, edit, run,
    /** 点在选中的东西上就对全部选中的生效，否则只对它。 */
    targets: (id: string): readonly string[] => (selected.value.includes(id) ? selected.value : [id]),
    menu(ids: readonly string[]): OcActionMenuEntry[] {
      if (!document.value || !table.value) return []
      const commands = commandMenu(document.value, table.value, ids, mode, command => t(`ocstateEditor.commands.${command}`), seat)
      const about = sources.menu(objectsOf(ids))
      return commands.length && about.length ? [...commands, { type: 'divider', key: 'sources' }, ...about] : [...commands, ...about]
    },
  }
}
