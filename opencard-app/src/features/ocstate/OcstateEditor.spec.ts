import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import OcTree from '../../components/standard/OcTree.vue'
import PropertyEditor from '../../shared/ui/property-editor/PropertyEditor.vue'
import { createTestSession } from '../editor-runtime/editorTestSession'
import type { EditorIssueSnapshot } from '../editor-runtime/model/editorIssue'
import OcstateEditor from './OcstateEditor.vue'
import OcstateLibrary from './OcstateLibrary.vue'
import { FIREBALL, ICE, ROOT, cardObject, desk, files, resetTestProject } from './ocstateTestProject'
import type { ObjectSources } from './useObjectSources'

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => [key.replace('ocstateEditor.', ''), ...Object.values(params ?? {})].join(' ') }),
}))
vi.mock('@tauri-apps/plugin-fs', async () => (await import('./ocstateTestProject')).memoryFs)
vi.mock('@tauri-apps/api/core', () => ({ convertFileSrc: (path: string) => `asset://${path}`, isTauri: () => false, invoke: vi.fn() }))
vi.mock('../workspace/store/projectStore', async () => ({ useProjectStore: (await import('./ocstateTestProject')).useTestProject }))

/** 只留下布局骨架的插槽；画布和各个面板自己另有测试。 */
const ProjectResourceWorkbench = {
  template: `<div>
    <slot name="leading" filter="" :clear-filter="() => {}" /><slot />
    <slot name="inspector" filter="" :clear-filter="() => {}" /><slot name="footer" />
  </div>`,
}

beforeEach(() => {
  resetTestProject()
  const source = { document: 'cards.ocdocument', card: 'fire', profile: 'p1', fingerprint: 'before' }
  files.set(`${ROOT}/${FIREBALL}/object.json`, cardObject({ amount: 3, source }))
})

async function open(objects: object, entities: object, now = 'before') {
  const session = createTestSession({
    path: `${ROOT}/第一局.ocstate`, resourceKind: 'workspace',
    draftContent: JSON.stringify({ format: 'ocstate', version: 1, root: 'table', objects: { table: desk, ...objects }, entities }),
  })
  const objectSources = {
    fingerprints: vi.fn(async () => new Map([[`${ROOT}/${FIREBALL}`, now]])),
    refresh: vi.fn<ObjectSources['refresh']>(async () => undefined),
    open: vi.fn<ObjectSources['open']>(async () => undefined),
  }
  const wrapper = mount(OcstateEditor, {
    props: { session, objectSources },
    global: { stubs: { ProjectResourceWorkbench, OcstateCanvas: true, OcstateLibrary: true, OcTree: true, PropertyEditor: true } },
  })
  await flushPromises()
  const tree = wrapper.getComponent(OcTree)
  const panel = () => {
    const editor = wrapper.findComponent(PropertyEditor)
    if (!editor.exists()) return null
    const { inputs, fieldWarnings } = editor.props()
    return {
      input: inputs[0]!, warnings: [...fieldWarnings!.values()],
      async set(fieldKey: string, value: unknown) {
        editor.vm.$emit('update-property', { key: inputs[0]!.key, fieldKey, value })
        await flushPromises()
      },
    }
  }
  return {
    wrapper, objectSources, tree,
    file: () => JSON.parse(session.state.draftContent),
    issues: () => (wrapper.emitted('issue-snapshot')!.slice(-1)[0]![0] as EditorIssueSnapshot).issues.map(({ description }) => description),
    panel,
    async select(...keys: string[]) {
      tree.vm.$emit('selection-change', { triggerKey: keys[keys.length - 1], selectedKeys: keys })
      await flushPromises()
      return panel()
    },
  }
}

describe('the table editor', () => {
  it('offers another object for one that cannot be found, and changes every copy at once', async () => {
    const { file, issues, select } = await open({ gone: 'objects/没了.ocobject' }, {
      table: { object: 'table', slots: { area: ['a', 'b'] } }, a: { object: 'gone', face: 'front' }, b: { object: 'gone', face: 'back' },
    })
    expect(issues()).toEqual(['issues.object-missing objects/没了.ocobject', 'issues.object-missing objects/没了.ocobject'])
    const before = await select('a')
    expect(before!.warnings).toEqual(['sources.missing'])
    expect(before!.input.fields.object).toMatchObject({ options: ['', FIREBALL, ICE] })

    await before!.set('object', '')
    expect(file().objects.gone).toBe('objects/没了.ocobject')
    await before!.set('object', ICE)
    expect(file()).toMatchObject({ objects: { gone: ICE }, entities: { a: { object: 'gone', face: 'front' }, b: { object: 'gone', face: 'back' } } })
    expect(issues()).toEqual([])
    expect((await select('b'))!.input.record.object).toBe('冰 v1.0')
  })

  it('points out objects whose card has changed and refreshes them all from the header', async () => {
    const { wrapper, objectSources, select } = await open({ fire: FIREBALL, ice: ICE }, {
      table: { object: 'table', slots: { area: ['a', 'b'] } }, a: { object: 'fire', face: 'front' }, b: { object: 'ice', face: 'front' },
    }, 'after')
    expect((await select('a'))!.warnings).toEqual(['sources.stale'])
    expect((await select('b'))!.warnings).toEqual([])
    const editor = wrapper.vm as unknown as { headerActions: object[]; onHeaderAction: () => void }
    expect(editor.headerActions).toEqual([{ key: 'refresh', icon: 'mdiRefresh', title: 'sources.refreshStale 1', badge: 1, disabled: false }])
    editor.onHeaderAction()
    expect(objectSources.refresh.mock.calls[0]![0].map(({ folder }) => folder)).toEqual([`${ROOT}/${FIREBALL}`])

    // 物体库里点刷新只刷新那一个
    wrapper.getComponent(OcstateLibrary).vm.$emit('action', { key: `${ROOT}/${FIREBALL}`, actionKey: 'edit-source', source: 'context' })
    expect(objectSources.open).toHaveBeenCalledWith(expect.objectContaining({ card: 'fire' }))
  })

  it('has nothing in the header while every card is as it was exported', async () => {
    const { wrapper } = await open({ fire: FIREBALL }, { table: { object: 'table' } })
    expect((wrapper.vm as unknown as { headerActions: object[] }).headerActions).toEqual([])
  })

  it('edits through the property panel and says next to the field why something cannot be done', async () => {
    const { file, panel, select } = await open({ ice: ICE }, {
      table: { object: 'table', slots: { area: ['a', 'b'] } }, a: { object: 'ice', face: 'front', x: 10, y: 10 }, b: { object: 'ice', face: 'front' },
    })
    await (await select('a'))!.set('x', '25')
    expect(file().entities.a).toEqual({ object: 'ice', face: 'front', x: 25, y: 10 })
    await panel()!.set('rotation', 'sideways')
    expect(panel()!.warnings).toEqual(['errors.number-invalid '])
    await panel()!.set('rotation', '90')
    expect(panel()!.warnings).toEqual([])
    expect(file().entities.a.rotation).toBe(90)

    await (await select('table'))!.set('slot:area', ['b', 'b'])
    expect(panel()!.warnings).toEqual(['errors.duplicate b'])
    expect(file().entities.table.slots.area).toEqual(['a', 'b'])
    // 换选别的，上一个的说明不留着；选了好几个就没有属性可改
    expect((await select('b'))!.warnings).toEqual([])
    expect(await select('a', 'b')).toBeNull()
  })

  it('carries out exactly what the structure tree said a drop would do', async () => {
    const { file, tree } = await open({ ice: ICE }, {
      table: { object: 'table', slots: { area: ['a', 'b'] } }, a: { object: 'ice', face: 'front', x: 10, y: 10 }, b: { object: 'ice', face: 'front' },
    })
    const move = { keys: ['b'], targetKey: 'a', position: 'before' as const }
    const { dropRule } = tree.props() as { dropRule: (move: object) => object }
    expect(dropRule(move)).toMatchObject({ label: 'drop.reorder area' })
    tree.vm.$emit('move', move)
    expect(file().entities.table.slots.area).toEqual(['b', 'a'])
    expect(dropRule({ keys: ['a'], targetKey: 'b', position: 'inside' })).toEqual({ denied: 'drop.noSlot' })
  })
})
