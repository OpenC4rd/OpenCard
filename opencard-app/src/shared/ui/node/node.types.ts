/** Key-only UI contract for node collections consumed by OcTree and OcAlbum. */
import type { IconToken, IconTone } from '../icon/iconRegistry'
import type { OcVisual } from '../visual/visual.types'
import type { OcActionDefinition, OcActionDivider } from '../action/action.types'

export type OcNodeKey = string

/** Locale-independent tone applied to the node label. */
type OcNodeTone = 'default' | 'muted' | 'subtle' | 'accent' | 'success' | 'warning' | 'danger'

export type OcNodeDropPosition = 'before' | 'inside' | 'after'

export interface OcNodeRenameSelection {
  start: number
  end: number
}

/** Read-only status chip shown in the node tail. */
export interface OcNodeBadge {
  type: 'badge'
  icon: IconToken
  tone?: IconTone
  label: string
}

/** Inline action definition; its `key` is reported back through the node action event. */
export type OcNodeAction = OcActionDefinition

/**
 * One ordered trailing line per node: secondary text, read-only status chips, and commands.
 * Commands are the parts that carry a `key`; views render them as buttons in the same order,
 * revealed on interaction.
 */
export type OcNodeTailPart = string | OcNodeBadge | OcNodeAction

/** The display-only subset of a tail, for views whose commands live elsewhere. */
export type OcNodeTailDisplayPart = string | OcNodeBadge

export type OcNodeContextEntry = OcNodeAction | OcActionDivider

/** Presentation of one node; its identity is the key it is stored under in `OcNodeCollection.items`. */
export interface OcNode {
  label: string
  /** 筛选时除了名称还匹配它（如图标的 Key）；不显示。 */
  searchText?: string
  /** 标题尚未准备好时显示骨架，并保留节点的布局空间。 */
  loading?: boolean
  /** 标签使用的 CSS `font-family` 值。只决定标签用哪套字面绘制，不影响色调、省略与节点几何；省略时沿用界面字体。 */
  labelFont?: string
  /** 标签之前的视觉；所有节点视图都以同样的方式渲染它。 */
  visual?: OcVisual
  /** 相册这类卡片视图独有的封面视觉，绘制在卡片的媒体区域；其余视图忽略它。 */
  cover?: OcVisual
  tone?: OcNodeTone
  /** Trailing line of the node, in order; text and badges are always visible, commands appear on interaction. */
  tail?: OcNodeTailPart | readonly OcNodeTailPart[]
  disabled?: boolean
  disabledReason?: string
  renamable?: boolean
  /** 重命名输入框的初始值；显示名与存储值不同时（如字典引用）传原始值。 */
  renameValue?: string
  renameSelection?: OcNodeRenameSelection
  draggable?: boolean
  expandable?: boolean
  /** 子项还没读进来时显示的数量；`children` 里有子项就数它们。 */
  childCount?: number
  /** Context-menu entries offered by this node. */
  contextActions?: readonly OcNodeContextEntry[] | (() => readonly OcNodeContextEntry[])
}

export interface OcNodeCollection {
  rootKeys: readonly OcNodeKey[]
  items: ReadonlyMap<OcNodeKey, OcNode>
  children: ReadonlyMap<OcNodeKey, readonly OcNodeKey[]>
}

export interface OcNodeSelectionEvent {
  triggerKey: OcNodeKey
  selectedKeys: OcNodeKey[]
}

export interface OcNodeExpansionEvent {
  key: OcNodeKey
  expanded: boolean
}

export interface OcNodeExpansionSyncEvent {
  expandedKeys: OcNodeKey[]
}

export interface OcNodeActivateEvent {
  key: OcNodeKey
}

export interface OcNodeActionEvent {
  key: OcNodeKey
  actionKey: string
  source: 'inline' | 'context'
}

export interface OcNodeRenameCommitEvent {
  key: OcNodeKey
  name: string
}

/** 拖放的落点；`targetKey === null` 是树的空白处。 */
export interface OcNodeLanding {
  targetKey: OcNodeKey | null
  position: OcNodeDropPosition
}

/** `keys` 是整组被拖的节点：拖选中的一个等于拖全部选中的。 */
export interface OcNodeMoveEvent extends OcNodeLanding {
  keys: readonly OcNodeKey[]
}

/** 拖放规则对一个落点的解释。 */
export interface OcNodeDropPlan {
  /** 松手后会发生什么，显示在拖动的连线上。 */
  label: string
  /** 真正的落点和指针所指不同时给出（如文件只能进文件夹，不能排序）；高亮和 `move` 都以它为准。 */
  landing?: OcNodeLanding
}

/** 不能放在这里，以及为什么。 */
export interface OcNodeDropRefusal {
  denied: string
}

/** 悬停时同步求值；`null` 是说不出具体理由的不能放。外部文件拖入时 `keys` 为空。 */
export type OcNodeDropRule = (move: OcNodeMoveEvent) => OcNodeDropPlan | OcNodeDropRefusal | null

/** 提示和执行出自同一次判断：能放时连同要做的事一起给出，说的和做的就不会两样。 */
export type OcNodeDropResolution = (OcNodeDropPlan & { run: () => void }) | OcNodeDropRefusal | null

/**
 * An external drop (files dragged in from outside the application) that landed on the tree.
 * `payload` is opaque: the view reports what the platform handed it and never interprets it.
 */
export interface OcNodeExternalDropEvent extends OcNodeLanding {
  payload: readonly string[]
}

export function normalizeNodeTail(
  tail: OcNode['tail'],
): readonly OcNodeTailPart[] {
  if (!tail) return []
  return Array.isArray(tail) ? tail : [tail]
}

/** A tail part is a command when it carries a badge-free `key`; badges are the only other object part. */
export function isNodeTailAction(part: OcNodeTailPart): part is OcNodeAction {
  return typeof part !== 'string' && part.type !== 'badge'
}
