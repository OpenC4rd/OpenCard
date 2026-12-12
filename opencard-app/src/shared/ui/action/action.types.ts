import type { IconToken, IconTone } from '../icon/iconRegistry'

export type ActionButtonSize = 'sm' | 'md' | 'lg'
export type ActionButtonVariant = 'solid' | 'soft' | 'ghost' | 'outline'


export interface OcActionDefinition {
  type?: 'action'
  key: string
  icon?: IconToken
  iconTone?: IconTone
  thumbnailStyle?: Readonly<Record<string, string>>
  thumbnailLabel?: string
  title?: string
  badge?: number
  badgeLabel?: string
  shortcut?: readonly string[]
  disabled?: boolean
  disabledReason?: string
  children?: readonly OcActionMenuEntry[] | (() => readonly OcActionMenuEntry[])
  /** 操作条空间不足时也不收进「更多」。 */
  alwaysVisible?: boolean
  /** 切换型操作的当前状态：给了就按切换按钮呈现（按下态与 aria-pressed）。 */
  active?: boolean
}

export interface OcActionDivider {
  type: 'divider'
  key: string
}

export type OcActionMenuEntry = OcActionDefinition | OcActionDivider

/** 操作条里的文本框。只有操作条支持，菜单和行尾命令仍然只有按钮。 */
export interface OcActionInput {
  type: 'input'
  key: string
  value: string
  /** 无可见标签，读屏与悬停提示用它。 */
  title: string
  placeholder?: string
  /** 宽度，单位是字符数。 */
  width: number
  /** 边输入边生效（筛选）；默认回车或失焦才提交，Esc 还原。 */
  live?: boolean
  autofocus?: boolean
}

/** 操作条的一项：操作、分隔线、文本框，或一段只读文字。 */
export type OcActionBarItem = OcActionMenuEntry | OcActionInput | string

export function actionChildren(action: OcActionDefinition): readonly OcActionMenuEntry[] {
  return typeof action.children === 'function' ? action.children() : action.children ?? []
}

export function hasActionChildren(action: OcActionDefinition): boolean {
  return typeof action.children === 'function' || Boolean(action.children?.length)
}

export interface OcActionChangePayload {
  key: string
  value: string
}

export interface OcActionSelectPayload {
  key: string
  /** 菜单栏里选中项所属的顶层菜单：折叠进「更多」后也能路由回原来的组。 */
  rootKey?: string
}
