// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { createBlock, type CardDocument } from '../../entities/card/model'
import { EMPTY_PROJECT_ICON_CATALOG } from '../workspace/services/projectIconCatalog'
import { createExportProfile, createExportRule, type ExportProfile } from '../workspace/model/projectExportProfile'
import { applyExportProfileField } from './exportProfileProperties'
import { prepareExportTask } from './exportPlanner'
import { runExportPlan } from './exportRunner'

type SlotInit = { slot: string; x?: string; y?: string; arrange?: 'row'; rotation?: string; visible?: string }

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

function prepare(document: CardDocument, patch: Partial<ExportProfile> = {}, paths = ['board.ocdocument']) {
  const profile = {
    ...createExportProfile('Objects'), rule: createExportRule('objects'),
    output: { directory: '/out', conflict: 'replace' as const, openFolder: false }, ...patch,
  }
  const destination = { exists: async () => true, ensureDirectory: async () => undefined, write: vi.fn(async () => undefined) }
  return prepareExportTask({
    profile, destination,
    source: {
      list: async () => paths,
      load: async sourcePath => ({ sourcePath, resourceRootPath: '/project', sourceFilePath: `/project/${sourcePath}`, document }),
    },
    environment: { projectIconCatalog: EMPTY_PROJECT_ICON_CATALOG },
  })
}

describe('object export', () => {
  it('writes trimmed faces with slot rectangles in millimetres', async () => {
    const result = await prepare(board([
      slot({ slot: 'deck', x: '5', y: '4' }),
      slot({ slot: 'row', x: '40', y: '4', arrange: 'row' }),
      // 绕中心转 90 度：20×30 变成 30×20，中心不动
      slot({ slot: 'turned', x: '70', y: '4', rotation: '90' }),
      slot({ slot: 'hidden', visible: 'false' }),
    ], [slot({ slot: 'deck', x: '1', y: '2' })]))
    if (!result.ok) throw new Error('expected a plan')

    expect(result.plan.entries.map(entry => entry.outputPath)).toEqual(['/out/board_Board.ocobject/front.png', '/out/board_Board.ocobject/back.png'])
    expect(result.plan.entries[0]!.render.document.faces.front.bleed).toBe(0)
    expect(result.plan.objects!.map(object => object.outputPath)).toEqual(['/out/board_Board.ocobject/object.json'])
    expect(JSON.parse(result.plan.objects![0]!.text)).toEqual({
      format: 'ocobject',
      version: 1,
      slots: { deck: {}, row: {}, turned: {}, hidden: {} },
      faces: {
        front: {
          w: 100, h: 60, image: 'front.png',
          layout: {
            deck: { x: 5, y: 4, w: 20, h: 30 },
            row: { x: 40, y: 4, w: 20, h: 30, arrange: 'row' },
            turned: { x: 65, y: 9, w: 30, h: 20 },
          },
        },
        back: { w: 100, h: 60, image: 'back.png', layout: { deck: { x: 1, y: 2, w: 20, h: 30 } } },
      },
    })
  })

  it('rejects slot names that are repeated on a face or not usable on a table', async () => {
    expect(await prepare(board([slot({ slot: 'deck' }), slot({ slot: 'deck' })])))
      .toMatchObject({ ok: false, issues: [{ code: 'invalid-slot', path: 'board.ocdocument · deck' }] })
    expect(await prepare(board([slot({ slot: '牌堆' })])))
      .toMatchObject({ ok: false, issues: [{ code: 'invalid-slot', path: 'board.ocdocument · 牌堆' }] })
  })

  it('reports cards that share a name instead of renaming them, and has no face variable', async () => {
    const rule = createExportRule('objects', '{{card:name}}')
    expect(await prepare(board([]), { rule }, ['a.ocdocument', 'b.ocdocument']))
      .toMatchObject({ ok: false, issues: [{ code: 'duplicate-object', path: 'Board' }] })
    expect(await prepare(board([]), { rule: createExportRule('objects', '{{face:key}}') }))
      .toMatchObject({ ok: false, issues: [{ code: 'unknown-variable', path: '{{face:key}}' }] })
  })

  it('exports the cards of a document that has them, otherwise the document itself, always with both faces', async () => {
    const withCards = { ...board([]), instances: ['One', 'Two'].map(name => ({ type: 'card-instance' as const, id: name, name, amount: '1', data: {} })) }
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
