import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { OcActionMenuEntry } from '../../shared/ui/action/action.types'
import OcstateCanvas from '../ocstate/OcstateCanvas.vue'
import OcstateLibrary from '../ocstate/OcstateLibrary.vue'
import type { OcstateBoard } from '../ocstate/ocstateBoard'
import { desk, resetTestProject } from '../ocstate/ocstateTestProject'
import type { ObjectFile } from '../ocstate/useObjectFiles'
import type { useOcstateActions } from '../ocstate/useOcstateActions'
import { FakeTableSocket } from './fakeTableSocket'
import { createTableClient } from './tableClient'
import TablePlayer from './TablePlayer.vue'
import TablePlayers from './TablePlayers.vue'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@tauri-apps/plugin-fs', async () => (await import('../ocstate/ocstateTestProject')).memoryFs)
vi.mock('@tauri-apps/api/core', () => ({ convertFileSrc: (path: string) => path, isTauri: () => false, invoke: vi.fn() }))
vi.mock('../workspace/store/projectStore', async () => ({ useProjectStore: (await import('../ocstate/ocstateTestProject')).useTestProject }))
const notices = vi.hoisted(() => ({ notifySuccess: vi.fn(), notifyWarning: vi.fn(), notifyError: vi.fn() }))
vi.mock('../notifications/titlebarNotices', () => notices)

beforeEach(() => {
  resetTestProject()
  vi.stubGlobal('WebSocket', FakeTableSocket)
})
afterEach(() => vi.unstubAllGlobals())

const faces = { front: { w: 60, h: 90, image: 'f00' }, back: { w: 60, h: 90, image: 'bac' } }
const mine: ObjectFile = {
  folder: '/p/冰.ocobject', name: '冰', reference: '冰.ocobject', amount: 1, faces,
  source: { document: 'cards.ocdocument', card: 'ice', profile: 'p', fingerprint: 'a' },
}

async function open(objects = new Map<string, ObjectFile>()) {
  const card = { object: 'ice', face: 'back', x: 100, y: 100 }
  const client = createTableClient({ base: 'http://h:1', code: '1', name: '我', load: async (url) => {
    if (url.endsWith('bac')) throw new Error('not yet')
  } })
  const host = FakeTableSocket.last
  host.welcome({
    format: 'ocstate', version: 1, root: 'table', objects: { table: desk, ice: { faces } },
    entities: { table: { object: 'table', slots: { area: ['a', 'b'] } }, a: card, b: card, spare: { object: 'ice', face: 'front' } },
  }, { assets: [{ hash: 'f00' }, { hash: 'bac' }] })
  const objectSources = { fingerprints: vi.fn(async () => new Map([['/p/冰.ocobject', 'a']])), refresh: vi.fn(), open: vi.fn() }
  const ProjectResourceWorkbench = { template: '<div><slot /><slot name="inspector" filter="" :clear-filter="() => {}" /><slot name="footer" /></div>' }
  const wrapper = mount(TablePlayer, {
    props: { client, name: '第一局', objects, objectSources, exportBusy: false, invites: [] },
    global: { stubs: { ProjectResourceWorkbench, OcstateCanvas: true, OcstateLibrary: true } },
  })
  await vi.waitFor(() => expect(client.loadedAssets.value.size).toBe(1))
  await flushPromises()
  const canvas = wrapper.getComponent(OcstateCanvas)
  const actions = canvas.props('actions') as ReturnType<typeof useOcstateActions>
  const library = wrapper.getComponent(OcstateLibrary)
  return { client, host, wrapper, canvas, actions, library, menu: (id: string) => (actions.menu([id]) as OcActionMenuEntry[]).map(({ key }) => key) }
}

it('sends what is done at the table to the host, and leaves chance to it', async () => {
  const { host, actions } = await open()
  actions.selected.value = ['b']
  actions.run('delete')
  expect(host.sentOf('act')).toEqual([])
  actions.run('flip')
  actions.run('shuffle')
  actions.run('roll')
  expect(host.sentOf('act').map(message => message.do)).toEqual([
    [{ type: 'face', id: 'b', face: 'front' }], [{ type: 'shuffle', ids: ['a', 'b'] }], [{ type: 'roll', ids: ['b'] }],
  ])
  // 选中跟到新的最上面那张；别人洗的不动自己的选中
  const place = (id: string, x = 100) => ({ type: 'move' as const, id, to: { owner: 'table', slot: 'area', x, y: 100 } })
  host.say({ type: 'applied', seq: 11, by: 'p1', ref: 2, did: ['shuffle'], ops: [place('b'), place('a')] })
  expect(actions.selected.value).toEqual(['a'])
  host.say({ type: 'applied', seq: 12, by: 'p2', did: ['shuffle'], ops: [place('a'), place('b')] })
  expect(actions.selected.value).toEqual(['a'])
})

it('says so instead of acting while the line is down', async () => {
  const { host, actions, wrapper } = await open()
  host.onclose!()
  await flushPromises()
  expect(wrapper.text()).toContain('tablePlay.offline')
  actions.run('flip', ['a'])
  expect(notices.notifyWarning).toHaveBeenCalledWith('ocstateEditor.errors.offline')
})

it('shows a picture only once it has arrived, and what is off the table', async () => {
  const { canvas, library, host, actions } = await open()
  const { front, back } = (canvas.props('state') as OcstateBoard).document.value!.objects.ice.faces!
  expect([front.image, back.image]).toEqual(['http://h:1/assets/f00', ''])
  expect(library.props('library').rootKeys).toEqual(['spare'])
  library.vm.$emit('action', { key: 'spare', actionKey: 'flip', source: 'context' })
  expect(host.sentOf('act')[0]).toMatchObject({ do: [{ type: 'face', id: 'spare', face: 'back' }] })
  actions.run('off-table', ['a'])
  await flushPromises()
  expect(library.props('library').rootKeys).toEqual(['a', 'spare'])
})

it('takes what someone else holds off the table and shows it in their hand', async () => {
  const { host, canvas } = await open()
  const { table, hands, hold } = canvas.props('state') as OcstateBoard
  host.say({ type: 'players', players: [{ id: 'p2', name: '小明' }] })
  host.say({ type: 'held', by: 'p2', ids: ['b', 'spare'], x: 7, y: 0 })
  expect(table.value!.nodes.has('b')).toBe(false)
  expect(table.value!.slots.get('table/area')!.slot.piles).toEqual([])
  expect(hands!.value).toMatchObject([{ name: '小明', x: 7, items: [{ id: 'b', dx: 100, dy: 100 }, { id: 'spare', dx: 0 }] }])
  // 只是挪动时，桌子不用重画
  const before = table.value
  host.say({ type: 'drag', by: 'p2', x: 9, y: 1 })
  expect(hands!.value[0]).toMatchObject({ x: 9, y: 1 })
  expect(table.value).toBe(before)
  hold!(['a'], 0, 0)
  expect(host.sentOf('hold')[0]).toMatchObject({ ids: ['a'] })
})

it('lets players take a panel, and the host add one or release any', async () => {
  const { host, canvas, menu, actions, wrapper } = await open()
  const { seat, table } = canvas.props('state') as OcstateBoard
  const mat = { slots: { hand: { view: 'hidden' } }, faces: { open: { w: 20, h: 20, layout: { hand: { x: 0, y: 0, w: 20, h: 20 } } } } }
  const say = (entities: object) => host.say({ type: 'state', seq: 10, reason: 'undo', assets: [], state: {
    format: 'ocstate', version: 1, root: 'table', objects: { table: desk, mat },
    entities: { table: { object: 'table', slots: { area: Object.keys(entities) } }, ...entities },
  } })
  const players = (isHost: boolean) => host.say({ type: 'players', players: [{ id: 'p1', name: '我', host: isHost, online: true }, { id: 'p2', name: '小明', online: true }] })
  say({ free: { object: 'mat' }, mine: { object: 'mat', player: 'p1' }, theirs: { object: 'mat', player: 'p2', counts: { hand: 3 } } })
  players(false)
  await flushPromises()
  expect(menu('free')).toContain('bind')
  expect([menu('mine').includes('unbind'), menu('theirs').includes('unbind'), menu('mine').includes('bind')]).toEqual([true, false, false])
  expect(['p1', 'p2', undefined].map(player => seat!.describe(player))).toEqual(['tablePlay.myPanel', 'tablePlay.panel', 'tablePlay.unclaimed'])
  expect(table.value!.nodes.get('theirs')!.node).toMatchObject({ player: 'p2', slots: [{ view: 'hidden', count: 3 }] })
  expect(wrapper.text()).not.toContain('tablePlay.addPanel')
  actions.run('bind', ['free'])
  expect(host.sentOf('act').map(message => message.do)).toEqual([[{ type: 'bind', id: 'free', player: 'p1' }]])

  players(true)
  await flushPromises()
  expect(menu('theirs')).toContain('unbind')
  expect(wrapper.text()).not.toContain('tablePlay.noPanel')
  say({})
  await flushPromises()
  expect(wrapper.text()).toContain('tablePlay.noPanel')
  await wrapper.getComponent(TablePlayers).get('.table-players__add').trigger('click')
  expect(host.sentOf('act')[1]).toMatchObject({ do: [{ type: 'create', object: 'mat', to: { owner: 'table', slot: 'area' } }] })
})

it('offers the source card only for objects of the own project', async () => {
  expect((await open(new Map([['ice', mine]]))).menu('a')).toContain('edit-source')
  expect((await open()).menu('a')).not.toContain('edit-source')
})

it('tells how far everyone has got and gives out the invite', async () => {
  const wrapper = mount(TablePlayers, { props: { you: 'p1', invites: [], seated: new Set(['p1']), players: [
    { id: 'p1', name: '我', host: true, online: true, assets: { done: 52, total: 52 } },
    { id: 'p2', name: '小明', online: true, ping: 23, assets: { done: 37, total: 52 } },
    { id: 'p3', name: '小红', online: false, assets: { done: 1, total: 52 } },
  ] } })
  expect(wrapper.findAll('.oc-row').map(row => row.text())).toEqual([
    '我tablePlay.hosttablePlay.youtablePlay.synced', '小明tablePlay.noPanel37/5223 ms', '小红tablePlay.away',
  ])
  expect(wrapper.find('img').exists()).toBe(false)
  await wrapper.setProps({ invites: ['http://192.168.1.5:17326/?code=1'] })
  await vi.waitFor(() => expect(wrapper.find('img').attributes('src')).toMatch(/^data:image\/svg\+xml/))
  const writeText = vi.fn(async () => undefined)
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
  await wrapper.get('.table-players__invite button').trigger('click')
  expect(writeText).toHaveBeenCalledWith('http://192.168.1.5:17326/?code=1')
})
