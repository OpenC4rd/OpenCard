import { describe, expect, it } from 'vitest'
import { planProjectEntryDrop } from './projectEntryDrop'

const directories = new Set(['/p/cards', '/p/cards/sets', '/p/images', '/p/.opencard'])
const plan = (keys: string[], targetKey: string | null, position: 'before' | 'inside' | 'after' = 'inside') =>
  planProjectEntryDrop({ root: '/p', isDirectory: path => directories.has(path) }, { keys, targetKey, position })

describe('planProjectEntryDrop', () => {
  it('puts everything into a folder: its own, the one holding the hovered file, or the project root', () => {
    const into = (directory: string) => ({ directory, moves: [{ from: '/p/a.txt', to: `${directory}/a.txt` }] })
    expect(plan(['/p/a.txt'], '/p/cards')).toEqual(into('/p/cards'))
    expect(plan(['/p/a.txt'], '/p/cards/fire.txt')).toEqual(into('/p/cards'))
    expect(plan(['/p/a.txt'], '/p/cards/fire.txt', 'before')).toEqual(into('/p/cards'))
    expect(plan(['/p/cards/b.txt'], null)).toEqual({ directory: '/p', moves: [{ from: '/p/cards/b.txt', to: '/p/b.txt' }] })
  })

  it('moves the whole selection, each folder once and nothing that is already there', () => {
    expect(plan(['/p/cards', '/p/cards/fire.txt', '/p/images/x.png', '/p/a.txt'], '/p/images')).toMatchObject({ moves: [
      { from: '/p/cards', to: '/p/images/cards' },
      { from: '/p/a.txt', to: '/p/images/a.txt' },
    ] })
  })

  it('refuses drops that change nothing, loop into themselves or touch managed content', () => {
    expect(plan(['/p/a.txt'], '/p/b.txt')).toBe('same')
    expect(plan(['/p/cards'], '/p/cards')).toBe('self')
    expect(plan(['/p/cards'], '/p/cards/sets')).toBe('self')
    expect(plan(['/p/a.txt'], '/p/.opencard')).toBe('managed')
    expect(plan(['/p/.opencard'], '/p/cards')).toBe('managed')
  })

  it('only resolves the folder for files dragged in from outside', () => {
    expect(plan([], '/p/a.txt')).toEqual({ directory: '/p', moves: [] })
    expect(plan([], '/p/.opencard')).toBe('managed')
  })
})
