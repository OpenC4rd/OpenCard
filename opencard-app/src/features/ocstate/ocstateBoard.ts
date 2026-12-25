/** 画布、拖放和命令眼里的牌桌。编辑器给的是打开着的文件，测试空间给的是连着主机的那张桌子。 */
import type { InjectionKey, Ref } from 'vue'
import type { OcstateDocument } from '../../entities/ocstate/ocstate'
import type { OcstateAct, OcstateRandomOp } from '../../entities/ocstate/ocstateOps'
import type { DragItem } from './ocstateDrop'
import type { PlacedTable } from './ocstateGeometry'
import type { OcstateSceneNode } from '../../entities/ocstate/ocstateScene'
import type { ObjectFile } from './useObjectFiles'

export interface OcstateEdit {
  label: string
  ops: readonly OcstateAct[]
  /** 随这次改动登记或改掉的引用：物体的键 → 路径。 */
  references?: Readonly<Record<string, string>>
  /** 连续的同一种小改动合成一步撤销。 */
  merge?: { family: string; target: string }
}

/** 别人拿在手里的：离开原处 (`x`, `y`)，`items` 的位置从桌面原点算。 */
export interface OcstateHand {
  by: string
  name: string
  items: readonly DragItem[]
  nodes: readonly OcstateSceneNode[]
  x: number
  y: number
}

/** 联机时自己是谁，以及怎么称呼一个主人（没有主人时也有说法）。 */
export interface OcstateSeat {
  readonly you: string
  readonly host: boolean
  describe: (player: string | undefined) => string
}
/** 画布给每个节点用；编辑器里没有。 */
export const SEAT_KEY: InjectionKey<OcstateSeat | undefined> = Symbol('ocstate-seat')

export interface OcstateBoard {
  document: Readonly<Ref<OcstateDocument | null>>
  /** 不含别人正拿着的，所以点不到也叠不上去。 */
  table: Readonly<Ref<PlacedTable | null>>
  hands?: Readonly<Ref<readonly OcstateHand[]>>
  seat?: OcstateSeat
  /** 自己手里拿着这些，离开原处这么远；空的就是放下。 */
  hold?: (ids: readonly string[], x: number, y: number) => void
  /** 可以画了。 */
  ready: Readonly<Ref<boolean>>
  /** 当场就知道做不成时返回原因（`ocstateEditor.errors` 里的键）。 */
  commit: (edit: OcstateEdit) => { ok: true } | { ok: false; error: string; name?: string }
  /** 刚洗出来或掷出来的结果，用来播动画。 */
  outcome?: Readonly<Ref<{ kind: OcstateRandomOp['type']; ops: readonly OcstateAct[] } | null>>
  /** 项目里的物体文件；不是从项目来的没有。 */
  objectFile: (key: string | undefined) => ObjectFile | null
  /** 要放上桌的物体在牌桌里用哪个键；没有这一项的牌桌不能增加东西。 */
  register?: (objects: Iterable<ObjectFile>) => { keys: ReadonlyMap<string, string>; references: Record<string, string> }
}
