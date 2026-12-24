/** 「编辑」菜单里的撤销和重做；工作台和测试空间共用。 */
import { isMacPlatform } from '../../../shared/model/platform'
import type { ShellMenuContribution } from '../shell.types'

export const UNDO_ACTION_KEY = 'undo-active-editor'
export const REDO_ACTION_KEY = 'redo-active-editor'

/** 平台主修饰键加一个字母的快捷键写法。 */
export const primaryShortcut = (key: string, shift = false): string[] => (isMacPlatform()
  ? [...(shift ? ['⇧'] : []), '⌘', key.toUpperCase()] : ['Ctrl', ...(shift ? ['Shift'] : []), key.toUpperCase()])

export const historyMenu = (
  translate: (key: string) => string,
  { canUndo, canRedo }: { canUndo: boolean; canRedo: boolean },
): ShellMenuContribution['actions'] => [
  { key: UNDO_ACTION_KEY, title: translate('app.menu.undo'), icon: 'mdiUndoVariant', shortcut: primaryShortcut('z'), disabled: !canUndo },
  {
    key: REDO_ACTION_KEY, title: translate('app.menu.redo'), icon: 'mdiRedoVariant',
    shortcut: isMacPlatform() ? primaryShortcut('z', true) : primaryShortcut('y'), disabled: !canRedo,
  },
]
