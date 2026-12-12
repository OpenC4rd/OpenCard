import type { Ref } from 'vue'
import type { SpaceKey } from './shellLocation'
import type {
  OcNodeActionEvent,
  OcNodeActivateEvent,
  OcNodeCollection,
  OcNodeDropRule,
  OcNodeExpansionEvent,
  OcNodeExpansionSyncEvent,
  OcNodeExternalDropEvent,
  OcNodeKey,
  OcNodeMoveEvent,
  OcNodeRenameCommitEvent,
  OcNodeSelectionEvent,
} from '../../shared/ui/node/node.types'
import type { IconToken, IconTone } from '../../shared/ui/icon/iconRegistry'
import type { OcActionDefinition, OcActionMenuEntry } from '../../shared/ui/action/action.types'

interface ShellAction {
  type?: 'action' | 'selection';
  key?: string;
  value?: string;
  options?: readonly OcActionMenuEntry[];
  hoverTip?: string;
  icon: IconToken;
  disabled?: boolean;
  badge?: number;
  badgeLabel?: string;
  children?: readonly OcActionMenuEntry[];
}

export interface ShellButton {
  tutorialKey?: string;
  icon?: IconToken;
  title: string;
  hoverTip?: string;
  key: string;
  disabled?: boolean;
  /** 紧跟标题的数字徽标（例如"这次提交会带上几条改动"）。 */
  badge?: number;
}

export type PageHeaderAction = OcActionDefinition | string

interface ShellTreeContent {
  type: 'tree';
  data: OcNodeCollection;
  selectedKeys?: readonly OcNodeKey[];
  expandedKeys?: readonly OcNodeKey[];
  role?: 'tree' | 'listbox' | 'menu';
  selectionMode?: 'none' | 'single' | 'multiple';
  activationMode?: 'none' | 'single-click' | 'double-click';
  selectionExpansionMode?: 'none' | 'expand' | 'expand-exclusive';
  scrollToSelection?: boolean;
  virtualized?: boolean;
  actionVisibility?: 'on-interaction' | 'always';
  tabNavigation?: 'roving' | 'none';
  externalDrop?: boolean;
  dropRule?: OcNodeDropRule;
  onSelectionChange?: (event: OcNodeSelectionEvent) => void;
  onExpansionChange?: (event: OcNodeExpansionEvent) => void;
  onExpansionSync?: (event: OcNodeExpansionSyncEvent) => void;
  onNodeActivate?: (event: OcNodeActivateEvent) => void;
  onAction?: (event: OcNodeActionEvent) => void;
  onRenameCommit?: (event: OcNodeRenameCommitEvent) => void;
  onMove?: (event: OcNodeMoveEvent) => void;
  onExternalDrop?: (event: OcNodeExternalDropEvent) => void;
  onAuxclick?: (event: MouseEvent) => void;
  captureInstance?: (instance: unknown) => void;
  /** 开始筛选时调用：内容按需加载的列表在这里补齐。 */
  onFilter?: () => void;
}

export type ShellActionHandler = (key: string) => void | Promise<void>

export interface ShellMenuContribution {
  actions: readonly OcActionMenuEntry[]
  onAction: ShellActionHandler
}

export interface ShellList {
  tutorialKey?: string;
  onAction?: ShellActionHandler;
  title: string;
  placeholder: string;
  key: string;
  actions: ShellAction[];
  content?: ShellTreeContent;
  filterable?: boolean;
}

export interface ShellListGroup {
  onAction?: ShellActionHandler;
  key: string;
  transitionKey?: string;
  title: string;
  icon?: IconToken;
  headButtons?: ShellButton[];
  lists: ShellList[];
}
export interface ShellTitleBarMenuGroup {
  onAction?: ShellActionHandler;
  key: string;
  label: string;
  badge?: number;
  badgeLabel?: string;
  actions: readonly OcActionMenuEntry[];
}

export interface ShellTitleBarAppAction {
  key: string;
  icon: IconToken;
  hoverTip?: string;
  disabled?: boolean;
}

export interface ShellProgressTask {
  key: string;
  title: string;
  progress: number;
  weight?: number;
  active?: boolean;
  detail?: string;
  cancellable?: boolean;
}

export interface ShellTitleBarWindowControl extends ShellTitleBarAppAction {
  group?: 'app' | 'window';
  danger?: boolean;
}
export interface ShellSpaceDefinition {
  key: SpaceKey
  labelKey: string
  icon: IconToken
  railGroup?: 'primary' | 'secondary'
  /** 不写就是一直可用；不可用时导航按钮隐藏，当前停留在此空间时会回到首页。 */
  available?: Readonly<Ref<boolean>>
}

export type ShellHeaderModel = {
  title: string
  titleLoading: boolean
  icon?: IconToken
  iconTone?: IconTone
  subtitle?: string
  actions: readonly PageHeaderAction[]
  onAction?: ShellActionHandler
}
