// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { matchesFilePathFilter, matchesFilePathPattern, resolveRelativePath } from './filePath'

describe('filePath filter matching', () => {
  it('matches brace-expanded wildcard extensions case-insensitively against basename', () => {
    const pattern = '*.{png,jpg,svg}'
    expect(matchesFilePathPattern('assets/cards/hero.PNG', pattern)).toBe(true)
    expect(matchesFilePathPattern('icon.svg', pattern)).toBe(true)
    expect(matchesFilePathPattern('assets/cards/data.json', pattern)).toBe(false)
  })

  it('enforces target kind alongside pattern filter', () => {
    expect(
      matchesFilePathFilter({ name: 'assets', isDirectory: true }, { target: 'file', pattern: '*' }),
    ).toBe(false)
    expect(
      matchesFilePathFilter({ name: 'assets', isDirectory: true }, { target: 'directory' }),
    ).toBe(true)
    expect(
      matchesFilePathFilter({ name: 'cards/frame.ocblock', isDirectory: false }, { target: 'file', pattern: '*.ocblock' }),
    ).toBe(true)
  })
})

describe('resolveRelativePath', () => {
  it('resolves against a directory, folding dot segments and keeping absolute paths', () => {
    expect(resolveRelativePath('/p/games/rw', 'images/a.webp')).toBe('/p/games/rw/images/a.webp')
    expect(resolveRelativePath('/p/games/rw', './../shared/./b.webp')).toBe('/p/games/shared/b.webp')
    expect(resolveRelativePath('/p', '../../x.webp')).toBe('/x.webp')
    expect(resolveRelativePath('', 'images/a.webp')).toBe('images/a.webp')
    expect(resolveRelativePath('C:\\p\\rw', 'images\\a.webp')).toBe('C:/p/rw/images/a.webp')
    expect(resolveRelativePath('/p', 'D:/assets/a.webp')).toBe('D:/assets/a.webp')
  })
})
