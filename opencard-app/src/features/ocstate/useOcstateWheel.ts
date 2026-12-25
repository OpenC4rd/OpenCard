/** 右键按住呼出的操作轮盘：往哪个方向移就选哪一项，松手执行；移回中间或按 Esc 是不选。 */
import { computed, onBeforeUnmount, shallowRef } from 'vue'
import type { OcActionDefinition } from '../../shared/ui/action/action.types'

/** 按住这么久才出来；更快松手算点一下，由调用方打开普通菜单。 */
const HOLD_MS = 160
/** 移动超过这么多就不等了，直接出来。 */
const MOVE_PIXELS = 6
/** 中间这么大（半径，像素）不选任何一项。 */
export const WHEEL_HOLE = 48
export const WHEEL_RADIUS = 104

/** 从正上方起顺时针数，这个方向是第几项；在中间时是 -1。 */
export function wheelIndex(x: number, y: number, count: number): number {
  if (!count || Math.hypot(x, y) < WHEEL_HOLE) return -1
  const turn = Math.atan2(x, -y) / (2 * Math.PI)
  return Math.round((turn + 1) * count) % count
}

interface Press { x: number; y: number; items: readonly OcActionDefinition[] }

export function useOcstateWheel(run: (key: string) => void) {
  const press = shallowRef<Press | null>(null)
  const open = shallowRef(false)
  const active = shallowRef(-1)
  let timer: ReturnType<typeof setTimeout> | undefined

  function close(): void {
    clearTimeout(timer)
    press.value = null
    open.value = false
    active.value = -1
  }
  onBeforeUnmount(close)

  return {
    /** 画出来的轮盘；没出来时是 null。 */
    shown: computed(() => (open.value && press.value ? { ...press.value, active: active.value } : null)),
    close,
    start({ clientX: x, clientY: y }: PointerEvent, items: readonly OcActionDefinition[]): void {
      close()
      press.value = { x, y, items }
      if (items.length) timer = setTimeout(() => { open.value = true }, HOLD_MS)
    },
    move({ clientX, clientY }: PointerEvent): void {
      if (!press.value?.items.length) return
      const [x, y] = [clientX - press.value.x, clientY - press.value.y]
      if (Math.hypot(x, y) > MOVE_PIXELS) open.value = true
      active.value = wheelIndex(x, y, press.value.items.length)
    },
    /** 返回 true 表示只是点了一下。 */
    release(): boolean {
      if (!press.value) return false
      const isClick = !open.value
      const chosen = press.value.items[active.value]
      close()
      if (chosen) run(chosen.key)
      return isClick
    },
  }
}
