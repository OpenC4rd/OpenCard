// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { createBlock, createTextBlock, type CardDocument, type CardInstanceRecord } from '../../entities/card/model'
import { EMPTY_PROJECT_ICON_CATALOG } from '../workspace/services/projectIconCatalog'
import { createExportProfile, createExportRule, type ExportProfile } from '../workspace/model/projectExportProfile'
import { applyExportProfileField } from './exportProfileProperties'
import { cardFingerprint } from './exportObjects'
import { prepareExportTask } from './exportPlanner'
import { runExportPlan } from './exportRunner'
import type { ExportObjectTarget } from './exportTask'

type SlotInit = { slot: string; x?: string; y?: string; arrange?: 'row' | 'free'; view?: 'count' | 'hidden'; rotation?: string; visible?: string }

function slot({ x = '0', y = '0', ...init }: SlotInit) {
  return {
    block: createBlock('slot-block', { width: '20mm', height: '30mm', ...init }),
    location: { id: `at-${init.slot}`, type: 'simple-container-location' as const, anchor: 'lt' as const, x: `${x}mm`, y: `${y}mm` },
  }
}

function board(front: ReturnType<typeof slot>[], back: ReturnType<typeof slot>[] = []): CardDocument {
  return {
    type: 'card-document', id: 'board', name: 'Board', version: '1', width: '100', height: '60', bleed: '3',
    faces: {
      front: { type: 'card-face', id: 'front', background: '#fff', children: front },
      back: { type: 'card-face', id: 'back', background: '#000', children: back },
    },
    instances: [],
  }
}

function card(id: string, patch: Partial<CardInstanceRecord> = {}): CardInstanceRecord {
  return { type: 'card-instance', id, name: id, amount: '1', data: {}, ...patch }
}

const environment = { projectIconCatalog: EMPTY_PROJECT_ICON_CATALOG }

function prepare(
  document: CardDocument,
  patch: Partial<ExportProfile> = {},
  paths = ['board.ocdocument'],
  targets?: ExportObjectTarget[],
) {
  const profile = {
    ...createExportProfile('Objects'), rule: createExportRule('objects'),
    output: { directory: '/out', conflict: 'replace' as const, openFolder: false }, ...patch,
  }
  const destination = { exists: async () => true, ensureDirectory: async () => undefined, write: vi.fn(async () => undefined) }
  return prepareExportTask({
    profile, targets, destination, environment,
    source: {
      list: async () => paths,
      load: async sourcePath => ({ sourcePath, resourceRootPath: '/project', sourceFilePath: `/project/${sourcePath}`, document }),
    },
  })
}

describe('object export', () => {
  it('writes trimmed faces with slot rectangles in millimetres', async () => {
    const result = await prepare(board([
      slot({ slot: 'deck', x: '5', y: '4', view: 'hidden' }),
      slot({ slot: 'row', x: '40', y: '4', arrange: 'row' }),
      // 绕中心转 90 度：20×30 变成 30×20，中心不动
      slot({ slot: 'turned', x: '70', y: '4', rotation: '90' }),
      slot({ slot: 'hidden', visible: 'false' }),
    ], [slot({ slot: 'area', x: '1', y: '2', arrange: 'free', view: 'count' }), slot({ slot: 'deck', visible: 'false' })]), { id: 'profile-1' })
    if (!result.ok) throw new Error('expected a plan')

    expect(result.plan.entries.map(entry => entry.outputPath)).toEqual(['/out/board_Board.ocobject/front.png', '/out/board_Board.ocobject/back.png'])
    expect(result.plan.entries[0]!.render.document.faces.front.bleed).toBe(0)
    expect(result.plan.objects!.map(object => object.outputPath)).toEqual(['/out/board_Board.ocobject/object.json'])
    expect(JSON.parse(result.plan.objects![0]!.text)).toEqual({
      format: 'ocobject',
      version: 1,
      // 这份文档没有卡牌，自己就是一个物体，所以不写 card
      source: { document: 'board.ocdocument', profile: 'profile-1', fingerprint: expect.stringMatching(/^[0-9a-f]{16}$/) },
      amount: 1,
      slots: { deck: { view: 'hidden' }, row: {}, turned: {}, hidden: {}, area: { view: 'count' } },
      faces: {
        front: {
          w: 100, h: 60, image: 'front.png',
          layout: {
            deck: { x: 5, y: 4, w: 20, h: 30 },
            row: { x: 40, y: 4, w: 20, h: 30, arrange: 'row' },
            turned: { x: 65, y: 9, w: 30, h: 20 },
          },
        },
        back: { w: 100, h: 60, image: 'back.png', layout: { area: { x: 1, y: 2, w: 20, h: 30, arrange: 'free' } } },
      },
    })
  })

  it('rejects slot names that are repeated on a face or not usable on a table', async () => {
    expect(await prepare(board([slot({ slot: 'deck' }), slot({ slot: 'deck' })])))
      .toMatchObject({ ok: false, issues: [{ code: 'invalid-slot', path: 'board.ocdocument: deck' }] })
    expect(await prepare(board([slot({ slot: '牌堆' })])))
      .toMatchObject({ ok: false, issues: [{ code: 'invalid-slot', path: 'board.ocdocument: 牌堆' }] })
  })

  it('reports cards that share a name instead of renaming them, and has no face variable', async () => {
    const rule = createExportRule('objects', '{{card:name}}')
    expect(await prepare(board([]), { rule }, ['a.ocdocument', 'b.ocdocument']))
      .toMatchObject({ ok: false, issues: [{ code: 'duplicate-object', path: 'Board' }] })
    expect(await prepare(board([]), { rule: createExportRule('objects', '{{face:key}}') }))
      .toMatchObject({ ok: false, issues: [{ code: 'unknown-variable', path: '{{face:key}}' }] })
  })

  it('exports the cards of a document that has them, otherwise the document itself, always with both faces', async () => {
    const withCards = { ...board([]), instances: [card('One'), card('Two')] }
    // 图片规则留下的范围和卡面不影响物体。
    const rule = { ...createExportRule('objects'), faces: 'front' as const }
    const names = async (document: CardDocument, patch: Partial<ExportProfile>) => {
      const result = await prepare(document, { rule, ...patch })
      return result.ok && result.plan.objects!.map(({ outputPath, text }) => [outputPath, Object.keys(JSON.parse(text).faces)])
    }
    expect(await names(withCards, { selection: 'blueprint' }))
      .toEqual([['/out/board_One.ocobject/object.json', ['front', 'back']], ['/out/board_Two.ocobject/object.json', ['front', 'back']]])
    expect(await names(board([]), { selection: 'instances' })).toEqual([['/out/board_Board.ocobject/object.json', ['front', 'back']]])
    expect(await names({ ...board([]), name: undefined }, {})).toEqual([['/out/board_board.ocobject/object.json', ['front', 'back']]])
  })

  it('writes which card each object came from and how many of it there are', async () => {
    const result = await prepare({ ...board([]), instances: [card('one', { amount: '3' }), card('two', { amount: '' }), card('three', { amount: 'x' })] })
    if (!result.ok) throw new Error('expected a plan')
    expect(result.plan.objects!.map(({ text }) => JSON.parse(text)).map(({ source, amount }) => [source.card, amount]))
      .toEqual([['one', 3], ['two', 0], ['three', 1]])
  })

  it('exports only the objects that are asked for, back into the folders they came from', async () => {
    const deck = slot({ slot: 'deck' })
    // 没点名的牌自己有问题（槽位名不合法），不挡别人
    const broken = card('one', { data: { [deck.block.id]: { slot: '牌堆' } } })
    const document = { ...board([deck]), instances: [broken, card('two', { name: 'Renamed since' })] }
    const target = (folder: string, id?: string) => ({ folder, source: { document: 'board.ocdocument', ...(id && { card: id }) } })
    // 同一张牌导出过两份的话，两份都换
    const result = await prepare(document, {}, undefined, [target('/project/objects/Old name.ocobject', 'two'), target('/project/copy.ocobject', 'two')])
    if (!result.ok) throw new Error('expected a plan')
    expect(result.plan.outputDirectory).toBe('/project/objects')
    expect(result.plan.entries.map(entry => entry.outputPath)).toEqual([
      '/project/objects/Old name.ocobject/front.png', '/project/objects/Old name.ocobject/back.png',
      '/project/copy.ocobject/front.png', '/project/copy.ocobject/back.png',
    ])
    expect(result.plan.objects!.map(object => object.outputPath))
      .toEqual(['/project/objects/Old name.ocobject/object.json', '/project/copy.ocobject/object.json'])

    const itself = await prepare(board([]), {}, undefined, [target('/project/objects/Board.ocobject')])
    expect(itself.ok && itself.plan.objects!.map(object => object.outputPath)).toEqual(['/project/objects/Board.ocobject/object.json'])
    // 牌已经不在了，就没有可导出的
    expect(await prepare(document, {}, undefined, [target('/project/objects/Gone.ocobject', 'gone')]))
      .toMatchObject({ ok: false, issues: [{ code: 'empty-plan' }] })
  })

  it('writes the object files after the images', async () => {
    const result = await prepare(board([]))
    if (!result.ok) throw new Error('expected a plan')
    const write = vi.fn(async (_path: string, _bytes: Uint8Array) => undefined)
    const ensureDirectory = vi.fn(async (_path: string) => undefined)
    const run = await runExportPlan({
      plan: result.plan,
      renderer: { render: async () => new Uint8Array([1]), reset: () => undefined },
      composer: { compose: async () => { throw new Error('unused') } },
      destination: { exists: async () => false, ensureDirectory, write },
      signal: new AbortController().signal,
      report: () => undefined,
    })
    expect(run).toMatchObject({ status: 'completed', total: 3, succeeded: 3 })
    expect(ensureDirectory).toHaveBeenCalledWith('/out/board_Board.ocobject')
    expect(write.mock.calls.map(([path]) => path)).toEqual([
      '/out/board_Board.ocobject/front.png', '/out/board_Board.ocobject/back.png', '/out/board_Board.ocobject/object.json',
    ])
    expect(JSON.parse(new TextDecoder().decode(write.mock.calls[2]![1]))).toMatchObject({ format: 'ocobject' })
  })

  it('moves the untouched default folder along with the rule', () => {
    const objects = applyExportProfileField(createExportProfile('A'), 'kind', 'objects')
    expect(objects).toMatchObject({ rule: { kind: 'objects', fileName: '{{document:file}}_{{card:name}}' }, output: { directory: 'objects' } })
    expect(applyExportProfileField(objects, 'kind', 'images').output.directory).toBe('exports')
    const custom = applyExportProfileField(objects, 'directory', 'table')
    expect(applyExportProfileField(custom, 'kind', 'images').output.directory).toBe('table')
  })
})

describe('card fingerprint', () => {
  const text = (content: string) => ({
    block: createTextBlock({ id: 'title', content }),
    location: { id: 'at-title', type: 'simple-container-location' as const, anchor: 'lt' as const, x: '0mm', y: '0mm' },
  })
  const deck = slot({ slot: 'deck' })
  const document = (patch: Partial<CardDocument> = {}, content = 'Fire', two: Partial<CardInstanceRecord> = {}): CardDocument => ({
    ...board([deck]),
    faces: { ...board([deck]).faces, front: { type: 'card-face', id: 'front', background: '#fff', children: [text(content), deck] } },
    instances: [card('one', { data: { title: { content: 'Ice' } } }), card('two', two)], ...patch,
  })
  const of = (source: CardDocument, index: number, dictionary?: Record<string, string>) =>
    cardFingerprint(source, source.instances[index]!, { ...environment, dictionary })

  it('changes with what the card shows, where its slots are and how many there are', async () => {
    const [one, two] = [await of(document(), 0), await of(document(), 1)]
    expect(one).not.toBe(two)
    // 母版上的字改了：盖掉了它的那张不受影响
    expect(await of(document({}, 'Water'), 0)).toBe(one)
    expect(await of(document({}, 'Water'), 1)).not.toBe(two)
    expect(await of(document({}, 'Fire', { amount: '2' }), 1)).not.toBe(two)
    const moved = document()
    moved.faces.front.children = [text('Fire'), slot({ slot: 'deck', x: '1' })]
    expect(await of(moved, 1)).not.toBe(two)
    expect(await of(document({}, '{{dictionary:hot}}'), 1, { hot: 'Fire' })).toBe(two)
    expect(await of(document({}, '{{dictionary:hot}}'), 1, { hot: 'Heat' })).not.toBe(two)
  })

  it('ignores what does not show: names, ids, bleed and the watermark of the export profile', async () => {
    const two = await of(document(), 1)
    expect(await of(document({ name: 'Renamed', bleed: '5' }, 'Fire', { name: 'Renamed' }), 1)).toBe(two)
    const renamed = document()
    renamed.faces.front.children = [text('Fire'), slot({ slot: 'deck' })]
    Object.assign(renamed.faces.front.children[1]!.block, { id: 'other', name: 'Other' })
    expect(await of(renamed, 1)).toBe(two)

    const watermark = { ...createExportProfile('W').watermark, enabled: true, text: 'draft' }
    const exported = await prepare(document(), { watermark })
    expect(exported.ok && JSON.parse(exported.plan.objects![1]!.text).source.fingerprint).toBe(two)
  })
})
