import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OcstateAct } from '../../entities/ocstate/ocstateOps'
import { FakeTableSocket } from './fakeTableSocket'
import { createTableClient, type TableClient } from './tableClient'
import { inviteUrl, parseInvite } from './tableProtocol'

/** 桌上从下到上是 a、b、c。 */
const table = (area = ['a', 'b', 'c']) => ({
  format: 'ocstate', version: 1, root: 'table',
  objects: { table: { slots: { area: {} }, faces: { top: { w: 1, h: 1 } } }, card: { faces: { front: { w: 1, h: 1 }, back: { w: 1, h: 1 } } } },
  entities: { table: { object: 'table', slots: { area } }, a: { object: 'card' }, b: { object: 'card' }, c: { object: 'card' } },
})
const top = (id: string): OcstateAct => ({ type: 'move', id, to: { owner: 'table', slot: 'area' } })
const flip = (id: string, face = 'back'): OcstateAct => ({ type: 'face', id, face })

let client: TableClient
const rejected = vi.fn()
const load = vi.fn<(url: string) => Promise<void>>()
const host = () => FakeTableSocket.last
const area = () => client.document.value!.entities.table.slots?.area
const face = (id: string) => client.document.value!.entities[id].face
const applied = (seq: number, by: string, ops: OcstateAct[], ref?: number) => host().say({ type: 'applied', seq, by, ref, ops })

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('WebSocket', FakeTableSocket)
  FakeTableSocket.opened = []
  rejected.mockReset()
  load.mockReset().mockResolvedValue(undefined)
  client = createTableClient({ base: 'http://10.0.0.2:17326', code: '482915', name: '小明', hostKey: 'key', onRejected: rejected, load })
})
afterEach(() => {
  client.leave()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('keeping up with the host', () => {
  beforeEach(() => host().welcome(table()))

  it('shows its own move at once and keeps it when the host agrees', () => {
    expect(host().url).toBe('ws://10.0.0.2:17326/ws')
    expect(host().sent[0]).toEqual({ type: 'join', version: 1, name: '小明', code: '482915', hostKey: 'key' })
    expect(client.act([top('a')])).toBe(true)
    expect(area()).toEqual(['b', 'c', 'a'])
    expect(host().sentOf('act')).toEqual([{ type: 'act', ref: 1, do: [top('a')] }])
    applied(11, 'p1', [top('a')], 1)
    expect(area()).toEqual(['b', 'c', 'a'])
    expect(client.touched.value).toBe(true)
  })

  it('puts its own move back on top of what someone else did first', () => {
    client.act([top('a')])
    applied(11, 'p2', [top('b')])
    expect(area()).toEqual(['c', 'b', 'a'])
    // 别人的编号和自己的一样也不会认错
    applied(12, 'p2', [flip('c')], 1)
    expect(area()).toEqual(['c', 'b', 'a'])
    applied(13, 'p1', [top('a')], 1)
    expect(area()).toEqual(['c', 'b', 'a'])
    expect(face('c')).toBe('back')
  })

  it('skips a whole act that no longer works and shows the rest', () => {
    client.act([flip('b'), top('a')])
    client.act([flip('c')])
    applied(11, 'p2', [{ type: 'delete', id: 'a' }])
    expect([face('b'), face('c')]).toEqual([undefined, 'back'])
  })

  it('takes back what the host rejects and says why', () => {
    client.act([top('a')])
    client.act([flip('b')])
    host().say({ type: 'rejected', ref: 1, error: 'slot-unknown', name: 'area' })
    expect(rejected).toHaveBeenCalledWith('slot-unknown', 'area')
    expect(area()).toEqual(['a', 'b', 'c'])
    expect(face('b')).toBe('back')
  })

  it('waits for the host to shuffle or roll, then tells who did it', () => {
    host().say({ type: 'players', players: [{ id: 'p1', name: '小明' }, { id: 'p2', name: '小红' }] })
    client.act([{ type: 'shuffle', ids: ['a', 'b', 'c'] }])
    expect(area()).toEqual(['a', 'b', 'c'])
    const ops = [top('c'), top('a'), top('b')]
    host().say({ type: 'applied', seq: 11, by: 'p1', ref: 1, did: ['shuffle'], ops })
    expect(area()).toEqual(['c', 'a', 'b'])
    expect(client.outcome.value).toMatchObject({ kind: 'shuffle', mine: true, by: { name: '小明' }, ops })
    host().say({ type: 'applied', seq: 12, by: 'p2', did: ['roll'], ops: [flip('a')] })
    expect(client.outcome.value).toMatchObject({ kind: 'roll', mine: false, by: { name: '小红' } })
  })

  it('asks once for the whole table when a number is missing, dropping only what was sent before asking', () => {
    client.act([top('a')])
    applied(12, 'p2', [flip('b')])
    applied(13, 'p2', [flip('b')])
    expect(host().sentOf('sync')).toHaveLength(1)
    client.act([flip('c')])
    host().say({ type: 'state', seq: 13, reason: 'sync', state: table(['b', 'a', 'c']), assets: [] })
    expect(area()).toEqual(['b', 'a', 'c'])
    expect(face('c')).toBe('back')
    applied(14, 'p1', [flip('c')], 2)
    applied(15, 'p2', [top('b')])
    expect(area()).toEqual(['a', 'c', 'b'])
    expect(host().sentOf('sync')).toHaveLength(1)
  })

  it('asks for the whole table when it meets an operation it does not know', () => {
    applied(11, 'p2', [flip('b'), { type: 'swap', id: 'a' } as unknown as OcstateAct])
    expect(host().sentOf('sync')).toHaveLength(1)
    // 没看懂的那批一条都不算，更不能当成删除
    expect(face('b')).toBeUndefined()
    expect(client.document.value!.entities.a).toBeDefined()
  })

  it('takes the outcome when it cannot see everything that was done', () => {
    host().say({ type: 'held', by: 'p2', ids: ['a'] })
    host().say({ type: 'applied', seq: 11, by: 'p2', entities: { a: null, b: { object: 'card', x: 9 } } })
    expect(client.document.value!.entities).toMatchObject({ b: { x: 9 } })
    expect(client.document.value!.entities).not.toHaveProperty('a')
    expect(client.held.value).toEqual([])
    applied(12, 'p2', [top('b')])
    expect(host().sentOf('sync')).toEqual([])
  })

  it('keeps count of what others do out of sight without touching the table', () => {
    const before = client.document.value
    host().say({ type: 'applied', seq: 11, ops: [] })
    expect(client.document.value).toBe(before)
    applied(12, 'p2', [top('a')])
    expect(area()).toEqual(['b', 'c', 'a'])
    expect(host().sentOf('sync')).toEqual([])
  })

  it('keeps acts on their way when the table is restarted or undone', () => {
    client.act([top('a')])
    host().say({ type: 'state', seq: 11, reason: 'restart', state: table(['c', 'b', 'a']), assets: [] })
    expect(client.touched.value).toBe(false)
    client.act([top('c')])
    expect(area()).toEqual(['b', 'a', 'c'])
    applied(12, 'p1', [top('a')], 1)
    applied(13, 'p1', [top('c')], 2)
    expect(area()).toEqual(['b', 'a', 'c'])
  })
})

describe('what is in hand', () => {
  beforeEach(() => host().welcome(table(), { held: [{ by: 'p1', ids: ['a'] }, { by: 'p2', ids: ['b', 'c'], x: 1, y: 2 }] }))

  it('tells the host once what it picked up, then only where it is now and then', () => {
    client.hold(['a'], 0, 0)
    client.hold(['a'], 1, 1)
    client.hold(['a'], 2, 2)
    client.hold(['a'], 3, 3)
    expect(host().sentOf('hold')).toEqual([{ type: 'hold', ref: 1, ids: ['a'], x: 0, y: 0 }])
    expect(host().sentOf('drag')).toEqual([{ type: 'drag', x: 1, y: 1 }])
    vi.advanceTimersByTime(40)
    expect(host().sentOf('drag')[1]).toEqual({ type: 'drag', x: 3, y: 3 })
    client.hold([], 0, 0)
    client.hold([], 0, 0)
    vi.advanceTimersByTime(1000)
    expect(host().sentOf('hold')).toHaveLength(2)
    expect(host().sentOf('drag')).toHaveLength(2)
  })

  it('follows what the others hold until it is put down, moved away or the line drops', () => {
    expect(client.held.value).toEqual([{ by: 'p2', ids: ['b', 'c'], x: 1, y: 2 }])
    host().say({ type: 'drag', by: 'p2', x: 5, y: 6 })
    host().say({ type: 'held', by: 'p1', ids: ['a'] })
    expect(client.held.value).toMatchObject([{ ids: ['b', 'c'], x: 5, y: 6 }])
    applied(11, 'p2', [{ type: 'rotate', id: 'b', rotation: 90 }, top('c')])
    expect(client.held.value).toMatchObject([{ ids: ['b'] }])
    host().say({ type: 'held', by: 'p2', ids: [] })
    expect(client.held.value).toEqual([])
  })
})

describe('losing and finding the host', () => {
  it('comes back as the same player with the table as it is now, and does not repeat what had no answer', () => {
    host().welcome(table())
    client.act([top('a')])
    host().onclose!()
    expect(client.status.value).toBe('offline')
    expect(area()).toEqual(['b', 'c', 'a'])
    expect(client.act([top('b')])).toBe(false)
    vi.advanceTimersByTime(1000)
    // 第一次没连上，隔得更久再试
    host().onclose!()
    vi.advanceTimersByTime(1000)
    expect(FakeTableSocket.opened).toHaveLength(2)
    vi.advanceTimersByTime(1000)
    host().welcome(table(['c', 'a', 'b']), { seq: 30 })
    expect(host().sent[0]).toMatchObject({ type: 'join', token: 'secret', hostKey: 'key' })
    expect(client.status.value).toBe('online')
    expect(area()).toEqual(['c', 'a', 'b'])
    expect(host().sentOf('act')).toEqual([])
    client.act([flip('a')])
    expect(host().sentOf('act')[0]).toMatchObject({ ref: 2 })
  })

  it('notices a dead line when nothing answers', () => {
    host().welcome(table())
    const line = host()
    vi.advanceTimersByTime(60_000)
    expect(client.status.value).toBe('online')
    client.act([top('a')])
    vi.advanceTimersByTime(10_000)
    expect(client.status.value).toBe('offline')
    expect(line.closed).toBe(true)
  })

  it('says the line is slow while something it did has no answer', () => {
    host().welcome(table())
    client.act([top('a')])
    applied(11, 'p1', [top('a')], 1)
    vi.advanceTimersByTime(1000)
    expect(client.slow.value).toBe(false)
    client.act([top('b')])
    vi.advanceTimersByTime(400)
    // 别人的消息不算答复
    applied(12, 'p2', [flip('c')])
    vi.advanceTimersByTime(100)
    expect(client.slow.value).toBe(true)
    applied(13, 'p1', [top('b')], 2)
    expect(client.slow.value).toBe(false)
  })

  it('gives up when it never got through, was turned away, or the host closed', () => {
    vi.advanceTimersByTime(8000)
    expect(client.status.value).toBe('failed')

    client = createTableClient({ base: 'http://h:1', code: '1', name: 'x', load })
    host().onopen!()
    host().say({ type: 'refused', reason: 'code' })
    expect([client.status.value, client.refusal.value]).toEqual(['refused', 'code'])

    client = createTableClient({ base: 'http://h:1', code: '1', name: 'x', load })
    host().welcome(table())
    host().say({ type: 'closed' })
    expect(client.status.value).toBe('closed')
    vi.advanceTimersByTime(60_000)
    expect(FakeTableSocket.opened).toHaveLength(3)
  })
})

describe('fetching the pictures', () => {
  const assets = (count: number, from = 0) => Array.from({ length: count }, (_, index) => ({ hash: `h${from + index}` }))
  const reports = () => host().sentOf('assets').map(({ done, total }) => `${done}/${total}`)

  it('fetches a few at a time and reports now and then, always ending on the final count', async () => {
    const finish: (() => void)[] = []
    load.mockImplementation(() => new Promise(resolve => { finish.push(resolve) }))
    host().welcome(table(), { assets: assets(6) })
    expect(reports()).toEqual(['0/6'])
    expect(load).toHaveBeenCalledTimes(4)
    expect(load).toHaveBeenCalledWith('http://10.0.0.2:17326/assets/h0')
    finish.splice(0).forEach(done => done())
    await vi.advanceTimersByTimeAsync(0)
    expect(load).toHaveBeenCalledTimes(6)
    expect(reports()).toEqual(['0/6'])
    await vi.advanceTimersByTimeAsync(250)
    finish.splice(0).forEach(done => done())
    await vi.advanceTimersByTimeAsync(250)
    expect(reports()).toEqual(['0/6', '4/6', '6/6'])
    expect([...client.loadedAssets.value]).toHaveLength(6)
  })

  it('reports anew for a new list or connection without fetching anything twice', async () => {
    host().welcome(table(), { assets: assets(2) })
    await vi.advanceTimersByTimeAsync(250)
    host().say({ type: 'state', seq: 11, reason: 'objects', state: table(), assets: assets(2, 1) })
    expect(reports()).toEqual(['0/2', '2/2', '1/2'])
    await vi.advanceTimersByTimeAsync(250)
    expect(reports()[3]).toBe('2/2')
    host().onclose!()
    await vi.advanceTimersByTimeAsync(1000)
    host().welcome(table(), { assets: assets(3) })
    expect(reports()).toEqual(['3/3'])
    expect(load).toHaveBeenCalledTimes(3)
  })

  it('tries again when one does not arrive, and never claims to have it', async () => {
    load.mockRejectedValue(new Error('gone'))
    host().welcome(table(), { assets: assets(1) })
    await vi.advanceTimersByTimeAsync(10_000)
    expect(load).toHaveBeenCalledTimes(3)
    expect(reports()).toEqual(['0/1'])
    load.mockResolvedValue(undefined)
    host().say({ type: 'state', seq: 11, reason: 'undo', state: table(), assets: assets(1) })
    await vi.advanceTimersByTimeAsync(250)
    expect(reports()).toEqual(['0/1', '0/1', '1/1'])
  })
})

it('reads an invite however it was pasted', () => {
  const invite = { base: 'http://192.168.1.5:17326', code: '482915' }
  expect(parseInvite(inviteUrl(invite))).toEqual(invite)
  expect(parseInvite(' 192.168.1.5:17326/?code=482915 ')).toEqual(invite)
  expect(parseInvite('来玩 http://192.168.1.5:17326/?code=482915 快')).toEqual(invite)
  expect(parseInvite('http://192.168.1.5:17326/')).toBeNull()
  expect(parseInvite('482915')).toBeNull()
  expect(parseInvite('')).toBeNull()
})
