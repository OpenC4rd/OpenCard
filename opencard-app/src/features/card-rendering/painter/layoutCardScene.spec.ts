// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { CardBlock } from '../../../entities/card/model'
import { parseRenderDocument } from '../renderParser'
import { createMockTextMeasurer } from '../text-layout'
import type { CanvasAssetStore, LoadedAsset } from './canvasAssetStore'
import { layoutBlockText } from './layoutBlockText'
import { layoutCardScene } from './layoutCardScene'

type Fields = Record<string, unknown>
type Node = { block: Fields; location: Fields }

/** 字号 4mm、行高 4mm；模拟的度量里一个汉字正好一个字号宽。 */
const text = (id: string, content: string, fields: Fields = {}) => (
  { id, name: id, type: 'text-block', content, fontSize: '4mm', lineHeight: '100%', ...fields })
const at = (block: Fields, anchor = 'lt'): Node => ({ block, location: { type: 'simple-container-location', id: `l-${block.id}`, anchor } })
const flow = (id: string, direction: string, children: [Fields, string?][], fields: Fields = {}) => ({
  id, name: id, type: 'flow-container-block', direction, gap: '1mm', ...fields,
  children: children.map(([block, align = 'start'], index) => (
    { block, location: { type: 'flow-container-location', id: `l-${block.id}`, index, align } })),
})

const measurer = createMockTextMeasurer()
function layout(children: Node[], assets?: CanvasAssetStore, customBlocks?: Parameters<typeof parseRenderDocument>[1]) {
  const face = (id: string, nodes: Node[]) => ({ type: 'card-face', id, background: '#fff', children: nodes })
  const { document } = parseRenderDocument({
    type: 'card-document', id: 'd', name: 'd', version: '1', width: '40', height: '80', instances: [],
    faces: { front: face('front', children), back: face('back', []) },
  } as never, customBlocks)
  const scene = layoutCardScene(document.faces.front, { measurer, assets })
  const rect = (id: string) => {
    const { x, y, width, height } = scene.nodeMap.get(id)!.localRect
    return [x, y, width, height].map(value => Math.round(value * 10) / 10)
  }
  return { scene, rect }
}

const pictures = (sizes: Record<string, [number, number]>) => ({
  getImage: (src: string) => (sizes[src] ? { width: sizes[src][0], height: sizes[src][1] } as LoadedAsset : null),
}) as CanvasAssetStore
const image = (fields: Fields) => ({ id: 'image', name: 'image', type: 'image-block', source: 'a.png', ...fields })

describe('layoutCardScene', () => {
  it('sizes text by its content, wrapping at the parent, and grows away from its anchor', () => {
    expect(layout([at(text('t', '四个汉字'), 'rb')]).rect('t')).toEqual([24, 76, 16, 4])
    expect(layout([at(text('t', '四个汉字', { textAlign: 'center' }), 'ct')]).rect('t')).toEqual([12, 0, 16, 4])
    expect(layout([at(text('t', '字'.repeat(25)), 'lb')]).rect('t')).toEqual([0, 68, 40, 12])
    expect(layout([at(text('t', '字'.repeat(6), { width: '10mm' }))]).rect('t')).toEqual([0, 0, 10, 12])
    expect(layout([at(text('t', '字'.repeat(25), { writingMode: 'vertical-rl' }))]).rect('t')).toEqual([0, 0, 8, 80])
  })

  it('paints measured text on the same lines, unshrunk', () => {
    for (const fields of [{}, { textAlign: 'end' }, { width: '11mm' }, { fontSize: '120%' }, { writingMode: 'vertical-rl', height: '11mm' }]) {
      const { scene } = layout([at(text('t', '字'.repeat(7), { overflow: 'shrink', ...fields }))])
      const { block, localRect: { width, height } } = scene.nodeMap.get('t')!
      const { runs, lines, contentWidth, contentHeight } = layoutBlockText(block as never, width, height, measurer)
      expect(runs[0]!.style.fontSize).toBeCloseTo('fontSize' in fields ? 4.2 : 4)
      expect(lines).toHaveLength('width' in fields || 'height' in fields ? 4 : 1)
      expect(contentWidth).toBeLessThanOrEqual(width)
      expect(contentHeight).toBeLessThanOrEqual(height)
    }
  })

  it('does not widen the box for punctuation hanging at the end of a line', () => {
    expect(layout([at(text('t', `${'字'.repeat(10)}，${'字'.repeat(11)}`))]).rect('t')).toEqual([0, 0, 40, 12])
  })

  it('keeps spaced letters on one line', () => {
    for (const [content, fields] of [['四个汉字', {}], ['Letters', {}], ['四个汉字', { writingMode: 'vertical-rl' }]] as const) {
      const { scene } = layout([at(text('t', `@style(spacing=1mm){${content}}`, fields))])
      const { block, localRect: { width, height } } = scene.nodeMap.get('t')!
      const { lines, runs } = layoutBlockText(block as never, width, height, measurer)
      expect(runs[0]).toMatchObject({ style: { letterSpacing: 1 } })
      expect(lines).toHaveLength(1)
    }
  })

  it('ignores a percent height of an inline image when the text has no height', () => {
    expect(layout([at(text('t', '@img(src=a.png,w=6mm,h=50%)'))]).rect('t')).toEqual([0, 0, 6, 6])
  })

  it('stacks stretched text in a column by its wrapped height', () => {
    const { rect } = layout([at(flow('column', 'tb', [
      [text('rules', '字'.repeat(12)), 'justify'], [text('flavor', '字'), 'end'], [text('gone', '字', { visible: 'false' })],
    ], { width: '20mm' }))])
    expect(rect('column')).toEqual([0, 0, 20, 17])
    expect(rect('rules')).toEqual([0, 0, 20, 12])
    expect(rect('flavor')).toEqual([16, 13, 4, 4])
  })

  it('wraps a container around its children, with percent children measured and placed alike', () => {
    const { rect } = layout([at(flow('row', 'rl', [[text('a', '字')], [text('half', '字'.repeat(8), { width: '50%' }), 'end']]), 'rt')])
    expect(rect('half')).toEqual([0, 0, 20, 8])
    expect(rect('row')).toEqual([15, 0, 25, 8])
    expect(rect('a')).toEqual([21, 0, 4, 4])
  })

  it('shares what sized children leave among the others', () => {
    const icon = { id: 'icon', name: 'icon', type: 'shape-block', width: '7mm', height: '7mm' }
    const row = layout([at(flow('row', 'lr', [[icon], [text('rules', '字'.repeat(15))]]))])
    expect([row.rect('rules'), row.rect('row')]).toEqual([[8, 0, 32, 8], [0, 0, 40, 8]])
    // 短的只占自己那点，剩下的给长的
    const mixed = layout([at(flow('row', 'lr', [[text('short', '字')], [text('a', '字'.repeat(9))], [text('b', '字'.repeat(9))]]))])
    expect([mixed.rect('short'), mixed.rect('a'), mixed.rect('b')]).toEqual([[0, 0, 4, 4], [5, 0, 16, 12], [22, 0, 16, 12]])
    // 竖排容器里文字不会变矮，让位的是图片
    const column = layout([at(flow('column', 'tb', [[image({})], [text('long', '字'.repeat(50))]], { height: '35mm' }))],
      pictures({ 'a.png': [100, 100] }))
    expect([column.rect('image'), column.rect('long')]).toEqual([[0, 0, 14, 14], [0, 15, 40, 20]])
    const nested = layout([at(flow('row', 'lr', [[icon], [flow('inner', 'tb', [[text('deep', '字'.repeat(15))]])]]))])
    expect(nested.rect('inner')).toEqual([8, 0, 32, 8])
  })

  it('keeps the ratio of images and QR codes', () => {
    const assets = pictures({ 'a.png': [200, 100] })
    expect(layout([at(image({}))], assets).rect('image')).toEqual([0, 0, 40, 20])
    expect(layout([at(image({ height: '5mm' }))], assets).rect('image')).toEqual([0, 0, 10, 5])
    expect(layout([at(image({ width: '6mm' }))], assets).rect('image')).toEqual([0, 0, 6, 3])
    expect(layout([at(image({}))], pictures({})).rect('image')).toEqual([0, 0, 40, 80])
    expect(layout([at(image({ source: '' }))], assets).rect('image')).toEqual([0, 0, 0, 0])
    expect(layout([at({ id: 'qr', name: 'qr', type: 'qrcode-block', content: 'x' })]).rect('qr')).toEqual([0, 0, 40, 40])
    const column = layout([at(flow('column', 'tb', [[image({}), 'justify'], [text('below', '字')]], { width: '10mm' }))], assets)
    expect([column.rect('column'), column.rect('below')]).toEqual([[0, 0, 10, 10], [0, 6, 4, 4]])
  })

  it('fills the parent where there is no content to measure', () => {
    expect(layout([at({ id: 's', name: 's', type: 'shape-block' })]).rect('s')).toEqual([0, 0, 40, 80])
    expect(layout([at({ id: 's', name: 's', type: 'shape-block', height: '3mm' })]).rect('s')).toEqual([0, 0, 40, 3])
  })

  it('applies size and look of a custom block once', () => {
    const box = {
      id: 'box', name: 'box', type: 'simple-container-block', width: '50%', height: '50%', rotation: '10', clip: 'true',
      children: [at(text('t', '字', { width: '100%' }))],
    }
    const { scene, rect } = layout([at(box)], undefined, {
      customBlocks: new Map([['box', { id: 'box', source: 'box.ocblock', state: 'ready' }]]),
    })
    expect(scene.paintOrderNodes.map(node => node.id)).toEqual(['box', 't'] satisfies CardBlock['id'][])
    expect(scene.nodeMap.get('box')).toMatchObject({ clip: true, block: { type: 'custom-block' } })
    expect(rect('t')).toEqual([0, 0, 20, 4])
    expect(scene.nodeMap.get('t')!.worldRotationDeg).toBeCloseTo(10)
  })
})
