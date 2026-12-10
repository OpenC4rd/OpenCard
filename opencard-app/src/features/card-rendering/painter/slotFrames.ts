/** 槽位框：槽位块自己不画任何东西，编辑视图和物体预览用反色虚线标出它的位置。 */
import type { CardSceneGraph } from '../geometry'

/**
 * `line` 是线宽（卡面单位）；`extra` 往同一条路径里添别的虚线。
 * 合成一条路径只描一次：分开描的话，重叠的线会反色两次又变回原样。
 */
export function strokeSlotFrames(ctx: CanvasRenderingContext2D, scene: CardSceneGraph, line: number, extra?: () => void): void {
  ctx.save()
  ctx.globalCompositeOperation = 'difference'
  ctx.strokeStyle = '#FFFFFF'
  ctx.lineWidth = line
  ctx.setLineDash([4 * line, 4 * line])
  ctx.beginPath()
  extra?.()
  for (const { block, obbCorners: [first, ...rest] } of scene.paintOrderNodes) {
    if (block.type !== 'slot-block') continue
    ctx.moveTo(first.x, first.y)
    for (const { x, y } of rest) ctx.lineTo(x, y)
    ctx.closePath()
  }
  ctx.stroke()
  ctx.restore()
}
