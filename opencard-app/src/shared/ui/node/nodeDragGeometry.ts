/** 树拖放的几何：来处到落点的曲线、贴边自动滚动的速度。纯函数，坐标都是视口像素。 */

/** 连线最多向右鼓出这么远；离得近时按落差收窄。 */
const MAX_BOW = 40
const HEAD_LENGTH = 7
const MAX_SCROLL_SPEED = 0.8

type Point = { x: number; y: number }

/**
 * 从按下的位置指到指针。统一向右鼓：名称都在左边，线不压字。
 * 只画 `start` 到 `end` 这一段（0–1），松手后靠它把线收起来。
 * `tip`、`angle` 是箭头的位置和朝向（度），`middle` 是整条曲线的中点，放说明文字。
 */
export function nodeDragCurve(
  from: Point, to: Point, start = 0, end = 1,
): { line: string; tip: Point; angle: number; middle: Point } {
  const bow = Math.min(MAX_BOW, Math.abs(to.y - from.y) / 4)
  // 二次贝塞尔的中点只走到控制点的一半，所以控制点放到两倍远。
  const control = { x: (from.x + to.x) / 2 + bow * 2, y: (from.y + to.y) / 2 }
  // 两个参数相同就是曲线上的点，不同就是那一段的控制点。
  const blend = (a: number, b: number, axis: 'x' | 'y') => (1 - a) * (1 - b) * from[axis]
    + ((1 - a) * b + a * (1 - b)) * control[axis] + a * b * to[axis]
  const at = (a: number, b: number): Point => ({ x: blend(a, b, 'x'), y: blend(a, b, 'y') })
  const slope = (axis: 'x' | 'y') => (1 - end) * (control[axis] - from[axis]) + end * (to[axis] - control[axis])
  const angle = Math.atan2(slope('y'), slope('x'))
  const tail = at(start, start)
  const bend = at(start, end)
  const tip = at(end, end)
  // 线停在箭头底边，不从尖上戳出来。
  const base = { x: tip.x - Math.cos(angle) * HEAD_LENGTH, y: tip.y - Math.sin(angle) * HEAD_LENGTH }
  return {
    line: `M${tail.x} ${tail.y}Q${bend.x} ${bend.y} ${base.x} ${base.y}`,
    tip,
    angle: angle * 180 / Math.PI,
    middle: at(0.5, 0.5),
  }
}

/** 指针进入上下边缘 `zone` 内开始滚动，越靠外越快；返回每毫秒的像素数，向上为负。 */
export function edgeScrollSpeed(y: number, top: number, bottom: number, zone: number): number {
  if (zone <= 0 || bottom - top < zone * 2) return 0
  const overshoot = y < top + zone ? y - (top + zone) : Math.max(0, y - (bottom - zone))
  return Math.max(-1, Math.min(1, overshoot / zone)) * MAX_SCROLL_SPEED
}
