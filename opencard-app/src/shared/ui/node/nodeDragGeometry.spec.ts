import { describe, expect, it } from 'vitest'
import { edgeScrollSpeed, nodeDragCurve } from './nodeDragGeometry'

describe('nodeDragCurve', () => {
  it.each([['down', 300], ['up', -300]])('bows right on the way %s and points at the pointer', (_, y) => {
    const { angle, middle } = nodeDragCurve({ x: 100, y: 0 }, { x: 100, y })
    expect(middle.x).toBeGreaterThan(100)
    expect(middle.y).toBe(y / 2)
    expect(Math.sign(Math.sin(angle * Math.PI / 180))).toBe(Math.sign(y))
  })

  it('keeps to the same curve while only a part of it is drawn', () => {
    const from = { x: 100, y: 0 }
    const to = { x: 140, y: 300 }
    const half = nodeDragCurve(from, to, 0, 0.5)
    expect(half.tip).toEqual(nodeDragCurve(from, to).middle)
    expect(nodeDragCurve(from, to, 0, 0).tip).toEqual(from)
    expect(nodeDragCurve(from, to, 0.5).line.startsWith(`M${half.tip.x} ${half.tip.y}Q`)).toBe(true)
    expect(nodeDragCurve(from, to, 1).tip).toEqual(to)
  })

  it('runs straight when both ends are level', () => {
    expect(nodeDragCurve({ x: 400, y: 20 }, { x: 100, y: 20 })).toMatchObject({ line: 'M400 20Q250 20 107 20', angle: 180 })
  })
})

describe('edgeScrollSpeed', () => {
  it('stays still in the middle and speeds up towards either edge', () => {
    const speed = (y: number) => edgeScrollSpeed(y, 100, 300, 20)
    expect(speed(200)).toBe(0)
    expect(speed(110)).toBeLessThan(0)
    expect(speed(102)).toBeLessThan(speed(110))
    expect(speed(290)).toBeGreaterThan(0)
    expect(speed(900)).toBe(speed(300))
  })

  it('never scrolls a tree too short to have a middle', () => {
    expect(edgeScrollSpeed(101, 100, 130, 20)).toBe(0)
    expect(edgeScrollSpeed(101, 100, 130, 0)).toBe(0)
  })
})
