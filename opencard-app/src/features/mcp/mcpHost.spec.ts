import { describe, expect, it } from 'vitest'
import { createExportProfile } from '../workspace/model/projectExportProfile'
import type { ExportPlan } from '../exporting/exportTask'
import { describeExportFiles, mergeExportProfile } from './exportTools'
import { projectRelativePath, type McpHost } from './mcpHost'

const host = { project: { projectPath: { value: '/games/duel' } } } as unknown as McpHost

describe('projectRelativePath', () => {
  it('accepts paths inside the open project', () => {
    expect(projectRelativePath(host, './art/ring.svg')).toBe('art/ring.svg')
    expect(projectRelativePath(host, '/games/duel/art/ring.svg')).toBe('art/ring.svg')
  })

  it.each(['../other/a.txt', 'art/../../a.txt', '/etc/hosts', '/games/duel2/a.txt', 'C:\\a.txt', '.git/config', 'art/.GIT/x'])(
    'refuses %s', (path) => { expect(() => projectRelativePath(host, path)).toThrow() },
  )
})

describe('mergeExportProfile', () => {
  const base = createExportProfile('Cards')

  it('keeps what was not mentioned, and starts from fresh settings when the kind changes', () => {
    expect(mergeExportProfile(base, { rule: { dpi: 150 } }).rule).toEqual({ ...base.rule, dpi: 150 })
    expect(mergeExportProfile(base, { rule: { kind: 'pdf', paper: { size: 'a3' } } }).rule)
      .toMatchObject({ kind: 'pdf', useAmount: true, paper: { size: 'a3', cropMarks: true } })
  })

  it('names a setting that does not exist', () => {
    expect(() => mergeExportProfile(base, { rule: { dpii: 3 } })).toThrow('profile.rule.dpii')
    expect(() => mergeExportProfile(base, { rule: { kind: 'zip' } })).toThrow('profile.rule.kind')
  })
})

describe('describeExportFiles', () => {
  it('reports the one PDF with its pages, and shortens a long list of images', () => {
    const entries = Array.from({ length: 80 }, (_, index) => ({ outputPath: `/out/${index}.png` }))
    expect(describeExportFiles({ entries, pdf: { outputPath: '/out/deck.pdf', pages: [{}, {}] } } as unknown as ExportPlan))
      .toEqual({ pages: 2, fileCount: 1, files: ['/out/deck.pdf'] })
    const images = describeExportFiles({ entries } as unknown as ExportPlan)
    expect(images).toMatchObject({ fileCount: 80 })
    expect(images.files).toHaveLength(50)
  })
})
