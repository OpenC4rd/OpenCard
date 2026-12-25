// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { createMockTextMeasurer } from '../text-layout'
import type { RenderReadyTextBlock } from '../render.types'
import { layoutBlockText } from './layoutBlockText'

function layout(fields: Partial<RenderReadyTextBlock>, width = 20, height = 10) {
  const block = { type: 'text-block', id: 'text', fontSize: '4mm', overflow: 'shrink', lineHeight: '100%', ...fields } as RenderReadyTextBlock
  return layoutBlockText(block, width, height, createMockTextMeasurer())
}

describe('layoutBlockText', () => {
  it('shrinks text just enough to fit its box, with inline sizes and outlines in proportion', () => {
    const { runs, lines } = layout({ content: '@style(size=8mm,stroke=#000 1mm){大}@br()小@br()小' })
    const [big, small] = [runs[0]!.style, runs[1]!.style]
    expect(big.fontSize).toBeCloseTo(small.fontSize * 2)
    expect(big.strokeWidth).toBeCloseTo(small.fontSize / 4)
    const bottom = Math.max(...lines.map(line => line.y + line.height))
    expect(bottom).toBeLessThanOrEqual(10)
    expect(bottom).toBeGreaterThan(9.5)
  })

  it('shrinks a title until it stays on one line', () => {
    const { lines } = layout({ content: '字'.repeat(6) }, 20, 5)
    expect(lines).toHaveLength(1)
    expect(lines[0]!.runs[0]!.style.fontSize).toBeCloseTo(20 / 6, 1)
  })

  it('leaves text alone that fits, or that may stick out', () => {
    expect(layout({ content: '标题', lineHeight: '150%' }, 20, 5).runs[0]!.style.fontSize).toBe(4)
    expect(layout({ content: '字'.repeat(60), overflow: 'visible' }).runs[0]!.style.fontSize).toBe(4)
  })

  it('stops at the smallest size', () => {
    expect(layout({ content: '字'.repeat(500) }).runs[0]!.style.fontSize).toBeCloseTo(4 * 25.4 / 72)
  })
})
