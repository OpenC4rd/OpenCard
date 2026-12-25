/**
 * 对选中实物的命令：翻面、旋转、洗牌、随机一面、叠放顺序、拿下桌、删除、微调位置。
 * 全部换算成操作，右键菜单和快捷键共用。
 */
import { hasClosedSlot, ownEntry, type OcstateDocument } from '../../entities/ocstate/ocstate'
import { movable, placeOf, type OcstateAct, type OcstateOp } from '../../entities/ocstate/ocstateOps'
import type { OcActionMenuEntry } from '../../shared/ui/action/action.types'
import type { IconToken } from '../../shared/ui/icon/iconRegistry'
import { invertMatrix, transformVector } from '../card-rendering/geometry/matrix2d'
import type { OcstateSeat } from './ocstateBoard'
import { keepInside, pileOf, sameSize, tenth, type PlacedTable } from './ocstateGeometry'

export type OcstateCommand =
  'flip' | 'shuffle' | 'roll' | 'bind' | 'unbind' |
  'turn-right' | 'turn-left' | 'to-front' | 'to-back' | 'off-table' | 'delete'

/** 编辑开局，还是照着开局试玩。 */
export type OcstateMode = 'edit' | 'play'
const ONLY_IN: Partial<Record<OcstateCommand, OcstateMode>> = {
  shuffle: 'play', roll: 'play', bind: 'play', unbind: 'play', delete: 'edit',
}
export const isAvailable = (command: OcstateCommand, mode: OcstateMode): boolean => (ONLY_IN[command] ?? mode) === mode

const facesOf = (document: OcstateDocument, id: string): string[] =>
  Object.keys(ownEntry(document.objects, ownEntry(document.entities, id)?.object)?.faces ?? {})

/** 当前面的下一面；只有一面时没有。 */
function nextFace(document: OcstateDocument, id: string): string | null {
  const entity = ownEntry(document.entities, id)
  const faces = facesOf(document, id)
  if (faces.length < 2) return null
  return faces[(Math.max(0, faces.indexOf(entity?.face ?? '')) + 1) % faces.length]
}

/** 洗选中的东西所在的整摞，压在上面的骰子这类大小不同的不算；洗成什么样由主机决定。 */
function shuffleOps(table: PlacedTable, selected: readonly string[]): OcstateAct[] {
  const piles = new Map(selected.flatMap((id) => {
    const pressed = table.nodes.get(id)?.node
    const pile = pressed ? pileOf(table, id).filter(other => sameSize(table.nodes.get(other)!.node, pressed)) : []
    return pile.length > 1 ? [[pile[0], pile] as const] : []
  }))
  return [...piles.values()].map(ids => ({ type: 'shuffle', ids }))
}

/** 不在桌上的只能翻面、旋转、掷一次和删除。洗牌和掷一次只提出要求，结果由主机随机，所有人看到的才一样。 */
export function commandOps(
  command: OcstateCommand,
  document: OcstateDocument,
  table: PlacedTable,
  selected: readonly string[],
  seat?: OcstateSeat,
): OcstateAct[] {
  const root = table.root.id
  if (command === 'shuffle') return shuffleOps(table, selected)
  const ids = selected.filter(id => ownEntry(document.entities, id))
  if (command === 'flip') {
    return ids.flatMap((id) => {
      const face = nextFace(document, id)
      return face ? [{ type: 'face', id, face }] : []
    })
  }
  if (command === 'roll') {
    const rolled = ids.filter(id => facesOf(document, id).length > 1)
    return rolled.length ? [{ type: 'roll', ids: rolled }] : []
  }
  if (command === 'bind' || command === 'unbind') {
    if (!seat) return []
    return ids.filter((id) => {
      const { player, object } = document.entities[id]
      if (command === 'bind') return !player && hasClosedSlot(ownEntry(document.objects, object))
      // 房主可以替别人放弃：离线的人占着时用得上
      return player && (seat.host || player === seat.you)
    }).map(id => ({ type: 'bind', id, player: command === 'bind' ? seat.you : null }))
  }
  if (command === 'turn-right' || command === 'turn-left') {
    const turned = (rotation = 0) => (rotation + (command === 'turn-right' ? 90 : -90) + 720) % 360
    return ids.map(id => ({ type: 'rotate', id, rotation: turned(document.entities[id].rotation) }))
  }
  if (command === 'delete') return ids.filter(id => id !== root).map(id => ({ type: 'delete', id }))
  const moving = movable(document, root, ids)
  if (command === 'to-back') moving.reverse()
  return moving.flatMap((id): OcstateOp[] => {
    const place = placeOf(document, id)
    if (!place) return []
    const { owner, slot } = place
    return [{ type: 'move', id, to: command === 'off-table' ? null : { owner, slot, ...(command === 'to-back' && { index: 0 }) } }]
  })
}

/** 按桌面方向挪一小步，叠放顺序不变；有一个不在自由摆放的槽位里就都不动。 */
export function nudgeOps(
  document: OcstateDocument,
  table: PlacedTable,
  selected: readonly string[],
  delta: { x: number; y: number },
): OcstateOp[] {
  const placed = movable(document, table.root.id, selected).flatMap(id => table.nodes.get(id) ?? [])
  if (placed.some(({ parent }) => parent!.slot.arrange !== 'free')) return []
  return [...new Set(placed.map(({ parent }) => parent!))].flatMap((parent) => {
    const { owner, slot, matrix } = parent
    const nodes = placed.filter(other => other.parent === parent).map(({ node }) => node)
    const step = transformVector(invertMatrix(matrix), delta)
    const xs = keepInside(nodes.map(({ cx }) => tenth(cx + step.x)), slot.w)
    const ys = keepInside(nodes.map(({ cy }) => tenth(cy + step.y)), slot.h)
    return nodes.map(({ id }, order): OcstateOp =>
      ({ type: 'move', id, to: { owner, slot: slot.name, index: slot.ids.indexOf(id), x: xs[order], y: ys[order] } }))
  })
}

const KEYS: Readonly<Record<string, OcstateCommand>> = {
  f: 'flip', r: 'turn-right', s: 'shuffle', d: 'roll', Delete: 'delete', Backspace: 'delete',
}

/** 画布上的快捷键；带 Ctrl、⌘、Alt 的留给应用。 */
export function commandForKey({ key, shiftKey, metaKey, ctrlKey, altKey }: KeyboardEvent): OcstateCommand | null {
  if (metaKey || ctrlKey || altKey) return null
  const command = KEYS[key.length === 1 ? key.toLowerCase() : key]
  return command === 'turn-right' && shiftKey ? 'turn-left' : command ?? null
}

/** 方向键一次挪 1 毫米，按住 Shift 挪 10 毫米。 */
export function arrowDelta({ key, shiftKey }: KeyboardEvent): { x: number; y: number } | null {
  const step = shiftKey ? 10 : 1
  if (key === 'ArrowLeft') return { x: -step, y: 0 }
  if (key === 'ArrowRight') return { x: step, y: 0 }
  if (key === 'ArrowUp') return { x: 0, y: -step }
  if (key === 'ArrowDown') return { x: 0, y: step }
  return null
}

const MENU: [OcstateCommand, IconToken, string[]?][] = [
  ['bind', 'mdiAccountCheckOutline'],
  ['unbind', 'mdiAccountRemoveOutline'],
  ['flip', 'mdiFlipToBack', ['F']],
  ['shuffle', 'mdiShuffleVariant', ['S']],
  ['roll', 'mdiDiceMultipleOutline', ['D']],
  ['turn-right', 'mdiRotateRight', ['R']],
  ['turn-left', 'mdiRotateLeft', ['Shift', 'R']],
  ['to-front', 'mdiArrangeBringForward'],
  ['to-back', 'mdiArrangeSendBackward'],
  ['off-table', 'mdiPackageVariantClosed'],
  ['delete', 'mdiTrashCanOutline', ['Del']],
]

/** 右键菜单：对这些实物做不了的命令不列。 */
export function commandMenu(
  document: OcstateDocument,
  table: PlacedTable,
  selected: readonly string[],
  mode: OcstateMode,
  title: (command: OcstateCommand) => string,
  seat?: OcstateSeat,
): OcActionMenuEntry[] {
  return MENU
    .filter(([command]) => isAvailable(command, mode))
    .filter(([command]) => commandOps(command, document, table, selected, seat).length)
    .map(([key, icon, shortcut]) => ({ key, icon, title: title(key), ...(shortcut && { shortcut }) }))
}
