// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { createSimpleContainerBlock, createTextBlock, type CardDocument, type RootChild } from '../../entities/card/model'
import { parseRenderDocument } from './renderParser'
import { createMockTextMeasurer } from './text-layout'
import { validateTextFit } from './validateTextFit'

/** 字号 4mm、行高 4mm：每行的基线在行顶往下 3.2mm。 */
function check(fields: Parameters<typeof createTextBlock>[0], container?: Record<string, string>) {
  const child: RootChild = {
    block: createTextBlock({ id: 'text', name: 'Rules', width: '20mm', height: '10mm', fontSize: '4mm', lineHeight: '100%', ...fields }),
    location: { id: 'location', type: 'simple-container-location', anchor: 'lt' },
  }
  const document: CardDocument = {
    type: 'card-document', id: 'document', name: 'Document', version: '1.0.0', description: '', notes: '',
    width: '63', height: '88', instances: [],
    faces: {
      front: {
        type: 'card-face', id: 'front', background: '#fff',
        children: [container ? { ...child, block: createSimpleContainerBlock({ id: 'box', ...container, children: [child] }) } : child],
      },
      back: { type: 'card-face', id: 'back', background: '#fff', children: [] },
    },
  }
  return validateTextFit(parseRenderDocument(document, { instanceId: 'ace' }).document, 'ace', undefined, createMockTextMeasurer())
}

describe('validateTextFit', () => {
  it('names the block whose last line ends up outside its box', () => {
    expect(check({ content: 'a@br()b@br()c@br()d' })).toEqual([expect.objectContaining({
      type: 'card-designer.rich-text.overflow',
      location: expect.objectContaining({ instanceId: 'ace', faceKey: 'front', blockId: 'text', blockPath: 'Rules', fieldKey: 'content' }),
    })])
    // 太长的词会折行，所以过宽也表现为放不下
    expect(check({ content: 'x'.repeat(60) })).toHaveLength(1)
  })

  it('accepts text that fits, only its line spacing sticking out, and hidden or empty blocks', () => {
    expect(check({ content: 'a@br()b' })).toEqual([])
    expect(check({ content: '7', height: '4mm', lineHeight: '150%' })).toEqual([])
    expect(check({ content: 'a@br()b@br()c@br()d', visible: 'false' })).toEqual([])
    expect(check({ content: '' })).toEqual([])
  })

  it('reports shrinking text only when even the smallest size does not fit', () => {
    const content = 'a@br()b@br()c@br()d'
    expect(check({ content, overflow: 'shrink' })).toEqual([])
    expect(check({ content, overflow: 'shrink', height: '4mm' })).toHaveLength(1)
    expect(check({ content, overflow: 'hidden' })).toHaveLength(1)
    expect(check({ content: '字'.repeat(20), writingMode: 'vertical-rl', overflow: 'shrink' })).toEqual([])
  })

  it('reports text that runs off the card or out of a clipping container', () => {
    const cutOff = [expect.objectContaining({ type: 'card-designer.rich-text.cut-off' })]
    // 卡牌高 88，每行 4
    expect(check({ content: '字'.repeat(5 * 22), height: '' })).toEqual([])
    expect(check({ content: '字'.repeat(5 * 23), height: '' })).toEqual(cutOff)
    expect(check({ content: '字', height: '', translateX: '-3mm' } as never)).toEqual(cutOff)
    expect(check({ content: '字', height: '', translateX: '-0.5mm' } as never)).toEqual([])
    expect(check({ content: '字字', height: '' }, { width: '6mm', height: '20mm', clip: 'true' })).toEqual(cutOff)
    expect(check({ content: '字字', height: '' }, { width: '6mm', height: '20mm' })).toEqual([])
  })

  it('measures vertical text across its columns', () => {
    const column = '字'.repeat(2)
    expect(check({ content: column.repeat(4), writingMode: 'vertical-rl' })).toEqual([])
    expect(check({ content: column.repeat(8), writingMode: 'vertical-rl' })).toHaveLength(1)
  })
})
