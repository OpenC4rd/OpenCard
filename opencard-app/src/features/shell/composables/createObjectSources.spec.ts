import { ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createBlock, createTextBlock, type CardDocument, type CardInstanceRecord } from '../../../entities/card/model'
import type { OcobjectSource } from '../../../entities/ocstate/ocobject'
import type { CardRenderEnvironment } from '../../card-rendering/renderPipeline'
import { createTestSession } from '../../editor-runtime/editorTestSession'
import { cardFingerprint } from '../../exporting/exportObjects'
import type { ExportPlan, ExportRunResult } from '../../exporting/exportTask'
import type { SourcedObject } from '../../ocstate/useObjectSources'
import { createExportProfile, createExportRule, type ExportProfile } from '../../workspace/model/projectExportProfile'
import { EMPTY_PROJECT_ICON_CATALOG } from '../../workspace/services/projectIconCatalog'
import { createObjectSources, exportFirstObjects } from './createObjectSources'

const notices = vi.hoisted(() => ({ notifyAppError: vi.fn(), notifyWarning: vi.fn() }))
vi.mock('../../notifications/titlebarNotices', () => notices)
beforeEach(() => vi.clearAllMocks())

const card = (id: string, patch: Partial<CardInstanceRecord> = {}): CardInstanceRecord =>
  ({ type: 'card-instance', id, name: id, amount: '1', data: {}, ...patch })

function cards(instances: CardInstanceRecord[], content = 'Fire'): CardDocument {
  const location = { id: 'at', type: 'simple-container-location' as const, anchor: 'lt' as const, x: '0mm', y: '0mm' }
  return {
    type: 'card-document', id: 'cards', name: 'Cards', version: '1', width: '60', height: '90', bleed: '0', instances,
    faces: {
      front: { type: 'card-face', id: 'front', background: '#fff', children: [
        { block: createTextBlock({ id: 'title', content }), location },
        { block: createBlock('slot-block', { slot: 'deck' }), location: { ...location, id: 'slot' } },
      ] },
      back: { type: 'card-face', id: 'back', background: '#000', children: [] },
    },
  }
}

const object = (folder: string, source: Partial<OcobjectSource>): SourcedObject =>
  ({ folder, source: { document: 'cards.ocdocument', profile: 'p1', fingerprint: '', ...source } })
const objectProfile = (id: string): ExportProfile => ({ ...createExportProfile(id), id, rule: { ...createExportRule('objects'), dpi: 150 } })

function setup({ documents = {} as Record<string, CardDocument>, profiles = [] as ExportProfile[] } = {}) {
  const renderEnvironment = ref<CardRenderEnvironment>({ projectIconCatalog: EMPTY_PROJECT_ICON_CATALOG })
  const session = createTestSession({ path: 'cards.ocdocument' })
  const options = {
    renderEnvironment,
    loadDocumentSnapshot: vi.fn(async (path: string) => {
      if (!documents[path]) throw new Error('missing')
      return { sourcePath: path, resourceRootPath: '/p', sourceFilePath: `/p/${path}`, document: documents[path] }
    }),
    listProfiles: vi.fn(async () => profiles),
    prepare: vi.fn(async (profile: ExportProfile) => (
      { ok: true as const, plan: { profile } as unknown as ExportPlan } as Awaited<ReturnType<Parameters<typeof createObjectSources>[0]['prepare']>>)),
    run: vi.fn(async () => ({ status: 'completed' }) as ExportRunResult | null),
    openDocument: vi.fn(async (_path: string) => session as typeof session | null),
    translate: (key: string, params?: Record<string, unknown>) => `${key} ${params?.path ?? ''}`.trim(),
  }
  return { options, session, sources: createObjectSources(options) }
}

describe('object source fingerprints', () => {
  it('works out what each card looks like now, leaving out sources that are gone', async () => {
    const document = cards([card('one'), card('two', { excludeFromExport: 'true' })])
    const { options, sources } = setup({ documents: { 'cards.ocdocument': document, 'table.ocdocument': cards([]) } })
    const result = await sources.fingerprints([
      object('/a', { card: 'one' }), object('/a-copy', { card: 'one' }), object('/table', { document: 'table.ocdocument' }),
      // 牌删了、不再参与导出、文档读不出来，还有以前没有卡牌、现在有了
      object('/deleted', { card: 'gone' }), object('/excluded', { card: 'two' }),
      object('/unreadable', { document: 'lost.ocdocument' }), object('/whole', {}),
    ])
    const one = await cardFingerprint(document, document.instances[0]!, options.renderEnvironment.value)
    expect([...result]).toEqual([
      ['/a', one], ['/a-copy', one], ['/table', await cardFingerprint(cards([]), null, options.renderEnvironment.value)],
    ])
    // 同一份文档只读一次
    expect(options.loadDocumentSnapshot).toHaveBeenCalledTimes(3)
  })

  it('leaves out a card that cannot be drawn without losing the others', async () => {
    const broken = { ...cards([card('one')]), faces: null } as unknown as CardDocument
    const { sources } = setup({ documents: { 'broken.ocdocument': broken, 'cards.ocdocument': cards([card('one')]) } })
    const result = await sources.fingerprints([object('/bad', { document: 'broken.ocdocument', card: 'one' }), object('/a', { card: 'one' })])
    expect([...result.keys()]).toEqual(['/a'])
  })

  it('waits for what the cards load on first use before settling on an answer', async () => {
    const document = cards([card('one')], '{{dictionary:hot}}')
    const { options, sources } = setup({ documents: { 'cards.ocdocument': document } })
    const loaded = { ...options.renderEnvironment.value, dictionary: { hot: 'Fire' } }
    options.renderEnvironment.value = {
      ...options.renderEnvironment.value,
      projectResourceEnvironment: {
        kind: 'project', namespace: 'test', rootPath: '/p', fontDocument: {}, fonts: {}, iconDocument: {}, iconCatalog: EMPTY_PROJECT_ICON_CATALOG,
        waitForResources: async () => { options.renderEnvironment.value = loaded },
      },
    }
    expect((await sources.fingerprints([object('/a', { card: 'one' })])).get('/a'))
      .toBe(await cardFingerprint(document, document.instances[0]!, loaded))
  })
})

describe('refreshing objects', () => {
  it('exports again with the profile each object came from, back into its own folder', async () => {
    const { options, sources } = setup({ profiles: [objectProfile('p1'), createExportProfile('Images now')] })
    const objects = [object('/a', { card: 'one' }), object('/b', { document: 'more.ocdocument', card: 'x', profile: 'gone' }), object('/c', { card: 'two' })]
    await sources.refresh(objects)

    expect(options.prepare.mock.calls).toEqual([
      [expect.objectContaining({
        id: 'p1', documents: ['cards.ocdocument'], rule: objectProfile('p1').rule,
        output: { directory: 'exports', conflict: 'replace', openFolder: false },
      }), [objects[0], objects[2]]],
      // 当时用的配置没了：按默认的来，但还记作那一条，下次刷新仍是同一批
      [expect.objectContaining({ id: 'gone', documents: ['more.ocdocument'], rule: createExportRule('objects') }), [objects[1]]],
    ])
    expect(options.run).toHaveBeenCalledTimes(2)
    expect(notices.notifyWarning).not.toHaveBeenCalled()
  })

  it('falls back to the default rule when the profile no longer makes objects', async () => {
    const { options, sources } = setup({ profiles: [{ ...createExportProfile('Images'), id: 'p1' }] })
    await sources.refresh([object('/a', { card: 'one' })])
    expect(options.prepare.mock.calls[0]![0]).toMatchObject({ id: 'p1', rule: { kind: 'objects' } })
  })

  it('says why a batch cannot be exported and goes on with the rest, but stops altogether when cancelled', async () => {
    const objects = [object('/a', { profile: 'p1' }), object('/b', { profile: 'p2' }), object('/c', { profile: 'p3' })]
    const { options, sources } = setup()
    options.prepare.mockResolvedValueOnce({ ok: false, issues: [{ code: 'invalid-slot', path: 'cards.ocdocument: 牌堆' }] })
    await sources.refresh(objects)
    expect(notices.notifyWarning.mock.calls).toEqual([['projectExport.validation.invalid-slot cards.ocdocument: 牌堆']])
    expect(options.run).toHaveBeenCalledTimes(2)

    options.run.mockClear().mockResolvedValueOnce({ status: 'cancelled' } as ExportRunResult)
    await sources.refresh(objects)
    expect(options.run).toHaveBeenCalledTimes(1)
  })

  it('reports what went wrong while preparing, unless it was cancelled', async () => {
    const { options, sources } = setup()
    options.prepare.mockRejectedValueOnce(new DOMException('Export cancelled', 'AbortError'))
    await sources.refresh([object('/a', {})])
    expect(notices.notifyAppError).not.toHaveBeenCalled()
    options.prepare.mockRejectedValueOnce(new Error('disk full'))
    await sources.refresh([object('/a', {})])
    expect(notices.notifyAppError).toHaveBeenCalledWith('OC-E5006', expect.objectContaining({ message: 'disk full' }))
  })
})

describe('going back to the source', () => {
  it('opens the document with that card selected, keeping the rest of its view', async () => {
    const { options, session, sources } = setup()
    await sources.open({ document: 'cards.ocdocument', card: 'two' })
    expect(options.openDocument).toHaveBeenCalledWith('cards.ocdocument')
    expect(session.state.viewState['card-designer']).toEqual({ view: { activeFace: 'front', selectedInstanceId: 'two' } })

    session.updateViewState('card-designer', { view: { activeFace: 'back', selectedInstanceId: 'one' }, other: 1 })
    await sources.open({ document: 'cards.ocdocument' })
    expect(session.state.viewState['card-designer']).toEqual({ view: { activeFace: 'back', selectedInstanceId: null }, other: 1 })
  })

  it('does nothing when the document cannot be opened', async () => {
    const { options, sources } = setup()
    options.openDocument.mockResolvedValueOnce(null)
    await expect(sources.open({ document: 'lost.ocdocument' })).resolves.toBeUndefined()
  })
})

describe('setting up the first table', () => {
  const first = async (names: string[], ok = true) => {
    const plan = {}
    const prepare = vi.fn(async () => (ok ? { ok, plan } : { ok, issues: [{ code: 'no-documents' }] }))
    const run = vi.fn()
    const project = { scanProjectEntries: async () => names.map(name => ({ name })) }
    await exportFirstObjects({ prepare, run, project, translate: (key: string) => key } as never, 'cards.ocdocument')
    return { plan, prepare, run }
  }

  it('exports the cards as objects only when the project has none', async () => {
    const { plan, prepare, run } = await first(['cards.ocdocument'])
    expect(prepare).toHaveBeenCalledWith(expect.objectContaining({
      documents: ['cards.ocdocument'], rule: expect.objectContaining({ kind: 'objects' }), output: expect.objectContaining({ directory: 'objects' }),
    }))
    expect(run).toHaveBeenCalledExactlyOnceWith(plan)
    expect((await first(['objects/a.ocobject'])).prepare).not.toHaveBeenCalled()
    expect((await first([], false)).run).not.toHaveBeenCalled()
  })
})
