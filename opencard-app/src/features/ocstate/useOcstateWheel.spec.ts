import { effectScope } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useOcstateWheel, wheelIndex } from './useOcstateWheel'

const items = ['up', 'right', 'down', 'left'].map(key => ({ key, title: key }))
const at = (clientX: number, clientY: number) => ({ clientX, clientY }) as PointerEvent
const run = vi.fn()

beforeEach(() => {
  vi.useFakeTimers()
  run.mockReset()
})
afterEach(() => vi.useRealTimers())
const open = () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  return effectScope().run(() => useOcstateWheel(run))!
}

it('counts clockwise from the top, with nothing in the middle', () => {
  expect([[0, -80], [80, 0], [0, 80], [-80, 0], [10, 10]].map(([x, y]) => wheelIndex(x, y, 4))).toEqual([0, 1, 2, 3, -1])
  expect(wheelIndex(-20, -80, 4)).toBe(0)
})

it('runs what the pointer was over when let go', () => {
  const wheel = open()
  wheel.start(at(100, 100), items)
  expect(wheel.shown.value).toBeNull()
  wheel.move(at(180, 100))
  expect(wheel.shown.value).toMatchObject({ x: 100, y: 100, active: 1 })
  expect(wheel.release()).toBe(false)
  expect(run.mock.calls).toEqual([['right']])
  expect(wheel.shown.value).toBeNull()
})

it('is only a click when let go at once, and nothing when held in the middle', () => {
  const wheel = open()
  wheel.start(at(0, 0), items)
  expect(wheel.release()).toBe(true)
  wheel.start(at(0, 0), items)
  vi.advanceTimersByTime(200)
  expect(wheel.shown.value).not.toBeNull()
  expect(wheel.release()).toBe(false)
  expect(run).not.toHaveBeenCalled()
})
