import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, nextTick, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OcstateFile } from '../../entities/ocstate/ocstate'
import { nodeDropZoneAt } from '../../shared/ui/drop/nodeDrop'
import { createTestSession } from '../editor-runtime/editorTestSession'
import type { ProjectFileChange } from '../workspace/model/projectFileChange'
import { FIREBALL, ICE, ROOT, cardObject, desk, fileChanges, files as disk, reads, resetTestProject } from './ocstateTestProject'
import { useOcstateDocument } from './useOcstateDocument'
import { useOcstateDrag } from './useOcstateDrag'

vi.mock('@tauri-apps/plugin-fs', async () => (await import('./ocstateTestProject')).memoryFs)
vi.mock('@tauri-apps/api/core', () => ({ convertFileSrc: (path: string) => `asset://${path}`, isTauri: () => false, invoke: vi.fn() }))
vi.mock('../workspace/store/projectStore', async () => ({ useProjectStore: (await import('./ocstateTestProject')).useTestProject }))

const wrappers: ReturnType<typeof mount>[] = []
beforeEach(() => {
  resetTestProject()
  // 坏的读不出来；藏起来的、装在别的物体里的不算项目里的物体
  disk.set(`${ROOT}/objects/坏的.ocobject/object.json`, '{')
  disk.set(`${ROOT}/.opencard/cache/内部.ocobject/object.json`, cardObject())
  disk.set(`${ROOT}/${FIREBALL}/里面.ocobject/object.json`, cardObject())
  disk.set(`${ROOT}/cards/法术.ocdocument`, '{}')
})
afterEach(() => {
  wrappers.splice(0).forEach(wrapper => wrapper.unmount())
  Reflect.deleteProperty(document, 'elementFromPoint')
  document.body.innerHTML = ''
  vi.useRealTimers()
})

async function open(patch: Partial<OcstateFile> & Record<string, unknown> = {}, resourceKind: 'workspace' | 'external' = 'workspace') {
  const content = { format: 'ocstate', version: 1, root: 'table', objects: { table: desk }, entities: { table: { object: 'table' } }, ...patch }
  const session = createTestSession({ path: `${ROOT}/tables/第一局.ocstate`, resourceKind, draftContent: `${JSON.stringify(content, null, 2)}\n` })
  const viewport = document.body.appendChild(document.createElement('div'))
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => viewport })
  const onDrop = vi.fn()
  const onLetGo = vi.fn()
  let state!: ReturnType<typeof useOcstateDocument>
  let drag!: ReturnType<typeof useOcstateDrag>
  wrappers.push(mount(defineComponent({
    setup() {
      state = useOcstateDocument(() => session)
      drag = useOcstateDrag({
        viewport: ref(viewport), state, toTable: (x, y) => ({ x, y }), zoom: () => 1,
        // 真正的编辑器按物体库解释这些键；这里一个文件夹写几次就放几个
        piecesOf: keys => keys.flatMap(key => state.files.value.get(key) ?? []),
        describe: plan => (plan ? `${plan.target.slot.name} ${plan.pile + plan.places.length}` : 'outside'),
        unusable: ({ name }) => `unusable ${name}`,
        onDrop: (edit, ids) => { onDrop(ids); expect(state.commit({ label: 'drop', ...edit })).toEqual({ ok: true }) },
        onLetGo,
      })
      return () => null
    },
  })))
  const ready = state.ready.value
  await flushPromises()
  return {
    session, state, drag, onDrop, onLetGo, viewport, readyAtFirst: ready,
    file: () => JSON.parse(session.state.draftContent) as OcstateFile & Record<string, unknown>,
    /** 从树里拖过来停在 (x, y)，返回那里的提示；`drop` 时松手。 */
    fromTree(keys: string[], x: number, y: number, drop = true) {
      const zone = nodeDropZoneAt(x, y)!
      const hint = zone.onHover(keys, { x, y })
      if (drop && hint && 'label' in hint) zone.onDrop()
      zone.onExit()
      return hint
    },
  }
}

describe('reading a table that refers to objects', () => {
  it('finds references from the project root and the pictures of its own objects next to the file', async () => {
    const { state, readyAtFirst } = await open({
      objects: { table: desk, fire: FIREBALL, lost: 'objects/没了.ocobject', broken: 'objects/坏的.ocobject', outside: '../secret.ocobject' },
      entities: {
        table: { object: 'table', slots: { area: ['e1', 'e2', 'e3', 'e4'] } },
        e1: { object: 'fire', face: 'front' }, e2: { object: 'lost' }, e3: { object: 'broken' }, e4: { object: 'outside' },
      },
    })
    expect(readyAtFirst).toBe(false)
    expect(state.ready.value).toBe(true)
    expect(state.document.value!.objects.table.faces!.top.image).toBe('asset:///p/tables/desk.png')
    expect(state.document.value!.objects.fire.faces!.front.image).toMatch(/^asset:\/\/\/p\/objects\/火球\.ocobject\/front\.png\?oc-revision=\d+$/)
    // 读不出来的画成占位框，名字还说得出来
    expect(state.scene.value!.issues.map(({ code, name }) => [code, name]))
      .toEqual([['object-missing', 'lost'], ['object-missing', 'broken'], ['object-missing', 'outside']])
    expect([state.objectName('fire'), state.objectName('lost'), state.objectName('table')]).toEqual(['火球', '没了', 'table'])
    expect([state.objectFile('fire')?.amount, state.objectFile('lost'), state.objectFile('table')]).toEqual([3, null, null])
  })

  it('lists every object folder of the project, but not hidden ones or ones inside another object', async () => {
    const { state } = await open()
    expect([...state.library.value].sort()).toEqual([`${ROOT}/${ICE}`, `${ROOT}/objects/坏的.ocobject`, `${ROOT}/${FIREBALL}`].sort())
    expect(state.files.value.get(`${ROOT}/${FIREBALL}`)).toMatchObject({ reference: FIREBALL, name: '火球', amount: 3 })
    expect(state.files.value.get(`${ROOT}/objects/坏的.ocobject`)).toBeNull()
  })

  it('cannot use references when the file is not part of the project', async () => {
    const { state } = await open({ objects: { table: desk, fire: FIREBALL } }, 'external')
    expect(state.inProject.value).toBe(false)
    expect(state.document.value!.objects.fire).toBeUndefined()
  })

  it('re-reads only the objects that changed, giving them a new picture address, and notices new and removed ones', async () => {
    vi.useFakeTimers()
    const { state } = await open({ objects: { table: desk, fire: FIREBALL } })
    const [fire, ice] = [state.files.value.get(`${ROOT}/${FIREBALL}`), state.files.value.get(`${ROOT}/${ICE}`)]
    const settle = async (...changes: ProjectFileChange[]) => {
      reads.length = 0
      fileChanges.value = changes
      await nextTick()
      await vi.advanceTimersByTimeAsync(250)
      await flushPromises()
    }
    // 牌桌自己保存、或者别的文件变了，不用重读
    await settle({ path: `${ROOT}/tables/第一局.ocstate`, kind: 'content' })
    expect(reads).toEqual([])

    disk.set(`${ROOT}/${FIREBALL}/object.json`, cardObject({ amount: 5 }))
    await settle({ path: `${ROOT}/${FIREBALL}/front.png`, kind: 'content' }, { path: `${ROOT}/${FIREBALL}/object.json`, kind: 'content' })
    expect(reads).toEqual([`${ROOT}/${FIREBALL}/object.json`])
    expect(state.objectFile('fire')!.amount).toBe(5)
    expect(state.objectFile('fire')!.faces!.front.image).not.toBe(fire!.faces!.front.image)
    expect(state.files.value.get(`${ROOT}/${ICE}`)).toBe(ice)

    disk.delete(`${ROOT}/${FIREBALL}/object.json`)
    disk.delete(`${ROOT}/${FIREBALL}/里面.ocobject/object.json`)
    disk.set(`${ROOT}/tokens/金币.ocobject/object.json`, cardObject())
    await settle({ path: `${ROOT}/${FIREBALL}`, kind: 'structure' }, { path: `${ROOT}/tokens/金币.ocobject`, kind: 'structure' })
    expect(state.library.value).toContain(`${ROOT}/tokens/金币.ocobject`)
    expect(state.library.value).not.toContain(`${ROOT}/${FIREBALL}`)
    expect(state.files.value.get(`${ROOT}/tokens/金币.ocobject`)).toMatchObject({ name: '金币' })
    expect(state.objectFile('fire')).toBeNull()

    // 整个上级文件夹拿走再放回来，只会收到它自己的路径
    const coin = disk.get(`${ROOT}/tokens/金币.ocobject/object.json`)!
    disk.delete(`${ROOT}/tokens/金币.ocobject/object.json`)
    await settle({ path: `${ROOT}/tokens`, kind: 'structure' })
    expect(state.files.value.get(`${ROOT}/tokens/金币.ocobject`)).toBeUndefined()
    disk.set(`${ROOT}/${FIREBALL}/object.json`, cardObject({ amount: 7 }))
    await settle({ path: `${ROOT}/objects`, kind: 'structure' })
    expect(state.objectFile('fire')!.amount).toBe(7)
    disk.delete(`${ROOT}/${FIREBALL}/object.json`)
    disk.set(`${ROOT}/tokens/金币.ocobject/object.json`, coin)
    await settle({ path: `${ROOT}/objects2`, oldPath: `${ROOT}/objects`, kind: 'structure' })
    expect(state.objectFile('fire')).toBeNull()
  })
})

describe('laying out a table', () => {
  it('registers what is dragged in from the library once and writes only its path', async () => {
    const { session, state, file, fromTree, onDrop } = await open({ note: '手写的备注' })
    const before = session.state.draftContent
    expect(fromTree([`${ROOT}/${FIREBALL}`], 100, 120)).toEqual({ label: 'area 1' })
    expect(file()).toMatchObject({
      note: '手写的备注', objects: { table: desk, 'huo-qiu': FIREBALL },
      entities: { table: { slots: { area: ['e1'] } }, e1: { object: 'huo-qiu', face: 'front', x: 100, y: 120 } },
    })
    expect(onDrop).toHaveBeenCalledWith(['e1'])
    expect(state.table.value!.nodes.get('e1')!.node).toMatchObject({ cx: 100, cy: 120, placeholder: false })

    // 再放同一个就用登记过的那个键；一次放下一组，叠成一摞，撤销也是一步
    fromTree([`${ROOT}/${FIREBALL}`, `${ROOT}/${FIREBALL}`, `${ROOT}/${ICE}`], 300, 200)
    expect(file().objects).toEqual({ table: desk, 'huo-qiu': FIREBALL, 'bing-v1-0': ICE })
    expect(file().entities).toMatchObject({
      table: { slots: { area: ['e1', 'e2', 'e3', 'e4'] } },
      e2: { object: 'huo-qiu', x: 300, y: 200 }, e3: { object: 'huo-qiu', x: 300, y: 200 }, e4: { object: 'bing-v1-0', x: 300, y: 200 },
    })
    await session.undo()
    expect(Object.keys(file().entities)).toEqual(['table', 'e1'])
    await session.undo()
    expect(session.state.draftContent).toBe(before)
  })

  it('says why something cannot be put down and leaves the file alone', async () => {
    const { session, state, fromTree } = await open()
    const before = session.state.draftContent
    expect(fromTree([`${ROOT}/${FIREBALL}`], 700, 10)).toEqual({ denied: 'outside' })
    expect(fromTree(['group:nothing'], 100, 100)).toBeNull()
    const files = new Map(state.files.value)
    files.set(`${ROOT}/${ICE}`, { ...files.get(`${ROOT}/${ICE}`)!, reference: null })
    state.files.value = files
    expect(fromTree([`${ROOT}/${ICE}`], 100, 100)).toEqual({ denied: 'unusable 冰 v1.0' })
    expect(session.state.draftContent).toBe(before)
  })

  it('drags what is on the table with the pointer, keeps its reference, and lets go of it on Escape', async () => {
    const { state, drag, file, session, onLetGo, onDrop } = await open({
      objects: { table: desk, fire: FIREBALL },
      entities: { table: { object: 'table', slots: { area: ['a', 'b'] } }, a: { object: 'fire', x: 100, y: 100 }, b: { object: 'fire', x: 300, y: 100 } },
    })
    const point = (type: string, clientX: number, clientY: number) => window.dispatchEvent(new PointerEvent(type, { clientX, clientY }))
    const click = vi.fn()
    const press = (id: string, x: number, y: number) =>
      drag.press(new PointerEvent('pointerdown', { clientX: x, clientY: y }), id, [id], click)

    press('a', 110, 100)
    point('pointermove', 210, 150)
    point('pointerup', 210, 150)
    // 按在离中心 10 毫米的地方，松手后还是差 10 毫米
    expect(file().entities).toMatchObject({ table: { slots: { area: ['b', 'a'] } }, a: { x: 200, y: 150 } })
    expect(file().objects).toEqual({ table: desk, fire: FIREBALL })
    expect(onLetGo).toHaveBeenLastCalledWith(new Map([['a', { x: 200, y: 150, angle: 0 }]]))
    // 离同样大小的不远，就叠到它的正上方
    press('a', 200, 150)
    point('pointermove', 306, 103)
    point('pointerup', 306, 103)
    expect(file().entities.a).toMatchObject({ x: 300, y: 100 })
    expect(state.table.value!.nodes.get('a')!.parent!.slot.piles).toMatchObject([{ count: 2 }])

    // 拿着两个，其中一个不见了，剩下的照样能放
    drag.press(new PointerEvent('pointerdown', { clientX: 300, clientY: 100 }), 'b', ['a', 'b'], click)
    point('pointermove', 400, 200)
    await vi.waitFor(() => expect(drag.drag.value?.items).toHaveLength(2))
    state.commit({ label: 'gone', ops: [{ type: 'delete', id: 'a' }] })
    point('pointerup', 400, 200)
    expect(onDrop).toHaveBeenLastCalledWith(['b'])
    press('b', 400, 200)
    point('pointermove', 300, 100)
    point('pointerup', 300, 100)

    const before = session.state.draftContent
    press('b', 300, 100)
    point('pointermove', 500, 300)
    // 一帧只算一次落点，等它画出来再按
    await vi.waitFor(() => expect(drag.drag.value?.hint).toBe('area 1'))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    point('pointerup', 500, 300)
    press('b', 300, 100)
    point('pointerup', 301, 100)
    expect(session.state.draftContent).toBe(before)
    expect(click).toHaveBeenCalledTimes(1)
  })

  it('drops a reference when nothing uses it any more, but not one that was unused to begin with or an object written in the file', async () => {
    const { state, file } = await open({
      objects: { table: desk, fire: FIREBALL, ice: ICE, box: { faces: {} } },
      entities: { table: { object: 'table', slots: { area: ['a', 'b'] } }, a: { object: 'fire' }, b: { object: 'fire' }, c: { object: 'box' } },
    })
    state.commit({ label: '', ops: [{ type: 'delete', id: 'a' }, { type: 'delete', id: 'c' }] })
    expect(Object.keys(file().objects)).toEqual(['table', 'fire', 'ice', 'box'])
    state.commit({ label: '', ops: [{ type: 'delete', id: 'b' }] })
    expect(Object.keys(file().objects)).toEqual(['table', 'ice', 'box'])
  })

  it('points every copy at another object by changing one line', async () => {
    const { state, file } = await open({
      objects: { table: desk, lost: 'objects/没了.ocobject' },
      entities: { table: { object: 'table', slots: { area: ['a', 'b'] } }, a: { object: 'lost', face: 'front' }, b: { object: 'lost', face: 'back' } },
    })
    const { entities } = file()
    state.commit({ label: '', ops: [], references: { lost: ICE } })
    expect(file()).toMatchObject({ objects: { lost: ICE } })
    expect(file().entities).toEqual(entities)
    expect(state.scene.value!.issues).toEqual([])
  })

  it('gives up the whole edit when one step of it is not allowed', async () => {
    const { state, session } = await open()
    const before = session.state.draftContent
    expect(state.commit({
      label: '', references: { fire: FIREBALL },
      ops: [
        { type: 'create', id: 'a', object: 'fire', to: { owner: 'table', slot: 'area' } },
        { type: 'create', id: 'b', object: 'fire', to: { owner: 'table', slot: 'nowhere' } },
      ],
    })).toEqual({ ok: false, error: 'slot-unknown', name: 'nowhere' })
    expect(session.state.draftContent).toBe(before)
  })
})
