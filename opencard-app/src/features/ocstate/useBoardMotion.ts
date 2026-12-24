/**
 * 让桌上的东西动起来：位置、角度或朝上的面变了，就从原来的样子过渡过来；洗牌和掷骰各有各的动作。
 * 只加在画面上，坐标和点选立刻就是新的，所以不会挡住下一步操作。动画都是叠加的，动到一半又变了也接得上。
 */
import { watch, type Ref } from 'vue'
import { ownEntry, type OcstateDocument } from '../../entities/ocstate/ocstate'
import type { OcstateRandomOp } from '../../entities/ocstate/ocstateOps'
import { prefersReducedMotion } from '../../shared/ui/foundation/prefersReducedMotion'
import { invertMatrix, transformPoint, type Matrix2D } from '../card-rendering/geometry/matrix2d'
import { angleOf, slotKey, type PlacedNode, type PlacedTable } from './ocstateGeometry'

/** 中心点和角度。 */
export interface Pose { x: number; y: number; angle: number }

/** 一次动得比这还多就直接换过去，省得卡住。 */
const MOVING_LIMIT = 200
/** 挪得比这远（毫米）的算飞过去，画在别的东西上面。 */
const FLIGHT = 2

/** 桌面坐标里的姿态换成某个槽位里的。 */
const within = (matrix: Matrix2D, { x, y, angle }: Pose): Pose =>
  ({ ...transformPoint(invertMatrix(matrix), { x, y }), angle: angle - angleOf(matrix) })
const inSlot = ({ x, y, w, h, rotation }: PlacedNode['node']): Pose => ({ x: x + w / 2, y: y + h / 2, angle: rotation })
const onTable = ({ matrix, node }: PlacedNode): Pose =>
  ({ ...transformPoint(matrix, { x: node.w / 2, y: node.h / 2 }), angle: angleOf(matrix) })
/** 转过去最近的方向。 */
const nearest = (angle: number): number => angle - Math.round(angle / 360) * 360

export function useBoardMotion(
  world: Ref<HTMLElement | null>,
  table: Readonly<Ref<PlacedTable | null>>,
  document: Readonly<Ref<OcstateDocument | null>>,
) {
  let landing: ReadonlyMap<string, Pose> | null = null

  function timing(factor = 1): KeyframeAnimationOptions | null {
    if (!world.value || typeof world.value.animate !== 'function' || prefersReducedMotion()) return null
    const style = getComputedStyle(world.value)
    const duration = Number.parseFloat(style.getPropertyValue('--oc-duration-layout')) * factor
    return duration > 0 ? { duration, easing: style.getPropertyValue('--oc-ease').trim() || 'ease' } : null
  }
  /** 手里拿着的那份画在后面，先碰到的是桌上的。 */
  function element(id: string): HTMLElement | null {
    return world.value?.querySelector<HTMLElement>(`[data-entity="${CSS.escape(id)}"]`) ?? null
  }

  /** 转到侧面时换成新的一面。 */
  function flip(target: HTMLElement, oldImage: string | undefined, options: KeyframeAnimationOptions): void {
    target.animate({ scale: ['1 1', '0 1', '1 1'] }, options)
    const image = target.querySelector<HTMLImageElement>(':scope > img')
    if (!image || !oldImage) return
    const old = image.cloneNode() as HTMLImageElement
    old.src = oldImage
    image.after(old)
    old.animate({ opacity: [1, 1, 0, 0], offset: [0, 0.5, 0.5, 1] }, options).onfinish = () => old.remove()
    image.animate({ opacity: [0, 0, 1, 1], offset: [0, 0.5, 0.5, 1] }, options)
  }

  watch([table, document], ([now, state], [before, oldState]) => {
    const from = landing
    landing = null
    const options = timing()
    if (!options || !now || !before || now === before || now.root.id !== before.root.id) return
    const moves: (() => void)[] = []
    for (const [id, placed] of now.nodes) {
      const { parent, node } = placed
      const old = before.nodes.get(id)
      if (!parent) continue
      const held = from?.get(id)
      // 还在同一个槽位里就比槽位里的位置：装着它的东西在动时，它跟着走就行
      const start = held ? within(parent.matrix, held)
        : old?.parent && slotKey(old.parent.owner, old.parent.slot.name) === slotKey(parent.owner, parent.slot.name) ? inSlot(old.node)
          : old && within(parent.matrix, onTable(old))
      if (!start) {
        moves.push(() => element(id)?.animate({ opacity: [0, 1] }, options))
        continue
      }
      const end = inSlot(node)
      const [dx, dy, turn] = [start.x - end.x, start.y - end.y, nearest(start.angle - end.angle)]
      const distance = Math.hypot(dx, dy)
      const flipped = old && ownEntry(oldState?.entities, id)?.face !== ownEntry(state?.entities, id)?.face
      if (distance < 0.05 && Math.abs(turn) < 0.05 && !flipped) continue
      moves.push(() => {
        const target = element(id)
        if (!target) return
        target.animate({ translate: [`${dx}px ${dy}px`, '0px 0px'], rotate: [`${turn}deg`, '0deg'] }, { ...options, composite: 'add' })
        if (distance > FLIGHT) target.animate({ zIndex: [1, 1] }, options)
        if (flipped) flip(target, old.node.image, options)
      })
    }
    if (moves.length <= MOVING_LIMIT) moves.forEach(move => move())
  }, { flush: 'post' })

  return {
    /** 紧接着的这次变化里，这些东西从手里的位置出发。 */
    letGo(from: ReadonlyMap<string, Pose>): void { landing = new Map([...landing ?? [], ...from]) },
    /** 洗牌往两边错开再合上；掷骰转几圈，掷出同一面也看得出掷过。 */
    play(kind: OcstateRandomOp['type'], ids: readonly string[]): void {
      const options = timing(2)
      if (!options || ids.length > MOVING_LIMIT) return
      ids.forEach((id, order) => {
        const width = table.value?.nodes.get(id)?.node.w ?? 0
        const aside = `${width * (order % 2 ? 0.4 : -0.4)}px 0px`
        element(id)?.animate(
          kind === 'roll' ? { rotate: ['0deg', '720deg'] } : { translate: ['0px 0px', aside, '0px 0px', aside, '0px 0px'] },
          { ...options, composite: 'add' },
        )
      })
    },
  }
}
