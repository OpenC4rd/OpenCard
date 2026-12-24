import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, nextTick, reactive, ref, shallowRef } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProjectFileChange } from '../workspace/model/projectFileChange'
import type { ObjectFile } from './useObjectFiles'
import { useObjectSources, type ObjectSources } from './useObjectSources'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key.split('.').pop()! }) }))
const project = vi.hoisted(() => ({ store: {} as Record<string, unknown> }))
vi.mock('../workspace/store/projectStore', () => ({ useProjectStore: () => project.store }))

const fileChanges = ref<readonly ProjectFileChange[]>([])
beforeEach(() => {
  fileChanges.value = []
  project.store = { fileChanges }
})

const object = (name: string, fingerprint?: string): ObjectFile => ({
  folder: `/p/${name}`, reference: name, name, amount: 1,
  ...(fingerprint !== undefined && { source: { document: 'cards.ocdocument', card: name, profile: 'p1', fingerprint } }),
})

const wrappers: ReturnType<typeof mount>[] = []
afterEach(() => {
  wrappers.splice(0).forEach(wrapper => wrapper.unmount())
  vi.useRealTimers()
})

async function setup(list: ObjectFile[], now: Record<string, string>) {
  const objects = shallowRef(list)
  const objectSources = {
    fingerprints: vi.fn<ObjectSources['fingerprints']>(async () => new Map(Object.entries(now).map(([name, value]) => [`/p/${name}`, value]))),
    refresh: vi.fn<ObjectSources['refresh']>(async () => undefined),
    open: vi.fn<ObjectSources['open']>(async () => undefined),
  }
  const props = reactive({ objectSources, exportBusy: false })
  let sources!: ReturnType<typeof useObjectSources>
  wrappers.push(mount(defineComponent({ setup() { sources = useObjectSources(() => objects.value, props); return () => null } })))
  await flushPromises()
  return { objects, objectSources, props, sources, stale: () => sources.stale.value.map(({ name }) => name) }
}

describe('objects whose card has changed since', () => {
  it('tells which ones they are and offers to refresh them in place', async () => {
    const list = [object('same', 'a'), object('changed', 'b'), object('gone', 'c'), object('old')]
    const { objectSources, props, sources, stale } = await setup(list, { same: 'a', changed: 'B' })
    // 以前导出的没有来源，来源不在了的也说不出改没改，都不提醒
    expect(objectSources.fingerprints.mock.calls.map(([asked]) => asked.map(({ folder }) => folder))).toEqual([['/p/same', '/p/changed', '/p/gone']])
    expect(stale()).toEqual(['changed'])
    expect(list.map(sources.staleAction)).toEqual([
      null, { key: 'refresh', icon: 'mdiRefresh', iconTone: 'warning', title: 'stale', alwaysVisible: true, disabled: false }, null, null,
    ])
    props.exportBusy = true
    expect(sources.staleAction(list[1]!)).toMatchObject({ disabled: true })
  })

  it('checks again when the cards may have changed, not when the objects or the table were saved', async () => {
    vi.useFakeTimers()
    const now: Record<string, string> = { fire: 'a' }
    const { objects, objectSources, stale } = await setup([object('fire', 'a')], now)
    const change = async (...paths: string[]) => {
      fileChanges.value = paths.map(path => ({ path, kind: 'content' as const }))
      await nextTick()
      await vi.advanceTimersByTimeAsync(400)
    }
    now.fire = 'b'
    await change('/p/objects/fire.ocobject/front.png', '/p/objects/fire.ocobject', '/p/第一局.ocstate',
      '/p/records/第一局.ocrecord', '/p/records/第一局.ocrecord/record.jsonl')
    expect(stale()).toEqual([])
    // 引用的字典、自定义块也会改变牌的样子，不只是文档自己
    await change('/p/第一局.ocstate', '/p/.opencard/dictionary.json')
    expect(stale()).toEqual(['fire'])
    expect(objectSources.fingerprints).toHaveBeenCalledTimes(2)

    objects.value = [object('fire', 'b')]
    await flushPromises()
    expect(stale()).toEqual([])
  })

  it('goes by the latest check even when an earlier one finishes after it', async () => {
    const { objects, objectSources, stale } = await setup([object('fire', 'a')], { fire: 'a' })
    let finish!: (value: ReadonlyMap<string, string>) => void
    objectSources.fingerprints.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    objects.value = [object('fire', 'a')]
    await nextTick()
    objects.value = [object('fire', 'a')]
    await flushPromises()
    finish(new Map([['/p/fire', 'outdated']]))
    await flushPromises()
    expect(stale()).toEqual([])
  })
})

describe('commands about where objects came from', () => {
  it('goes back to one card, and refreshes any that still have one', async () => {
    const list = [object('fire', 'a'), object('ice', 'b'), object('gone', 'c'), object('old')]
    const { objectSources, sources } = await setup(list, { fire: 'a', ice: 'B' })
    const keys = (objects: ObjectFile[]) => sources.menu(objects).map(({ key }) => key)
    expect(keys([list[0]!])).toEqual(['edit-source', 'refresh'])
    expect(keys(list)).toEqual(['refresh'])
    expect(keys([list[0]!, list[2]!])).toEqual(['edit-source', 'refresh'])
    expect(keys([list[2]!, list[3]!])).toEqual([])

    sources.run('refresh', list)
    expect(objectSources.refresh).toHaveBeenCalledWith([list[0], list[1]])
    sources.run('edit-source', [list[2]!, list[1]!])
    expect(objectSources.open).toHaveBeenCalledWith(list[1]!.source)
    sources.run('edit-source', [list[2]!])
    expect(objectSources.open).toHaveBeenCalledTimes(1)
  })
})
