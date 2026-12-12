import { flushPromises } from '@vue/test-utils'
import { effectScope, shallowRef, type EffectScope } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FilePathDirectoryEntry, FilePathFilter, FilePathScope } from '../../../model/filePath'
import { useFilePickerSource } from './useFilePickerSource'

const dir = (name: string): FilePathDirectoryEntry => ({ name, isDirectory: true })
const file = (name: string): FilePathDirectoryEntry => ({ name, isDirectory: false })
const PROJECT: Record<string, FilePathDirectoryEntry[]> = {
  '': [file('cover.png'), file('notes.txt'), dir('art'), dir('exports')],
  art: [dir('heroes')],
  'art/heroes': [file('fire.png')],
  exports: [file('fire.png')],
}

function createScope(key: string, prefix: string, tree: Record<string, FilePathDirectoryEntry[]>): FilePathScope {
  return { key, label: key, prefix, outputDirectory: 'exports', readDirectory: vi.fn(async (directory: string) => tree[directory] ?? []) }
}

let scope: EffectScope | null = null
afterEach(() => scope?.stop())

function createSource(filter: FilePathFilter = { target: 'file', pattern: '*.png' }, value = '') {
  scope = effectScope()
  const project = createScope('project', '', PROJECT)
  const scopes = shallowRef<readonly FilePathScope[]>([project, createScope('pack', 'a/b@1.0.0#', { '': [file('badge.png')] })])
  const source = scope.run(() => useFilePickerSource({ scopes: () => scopes.value, filter: () => filter, hideOutput: { value: () => value } }))!
  return { source, scopes, project }
}

describe('useFilePickerSource', () => {
  it('lists folders first, keeps only matching files and leaves out exported results', async () => {
    const { source } = createSource()
    await source.reveal!('')
    expect(source.data.rootKeys).toEqual(['scope::project', 'scope::pack'])
    expect(source.data.children.get('scope::project')).toEqual(['dir::project::art', 'file::project::cover.png'])
    expect(source.valueOf('file::pack::badge.png')).toBe('a/b@1.0.0#badge.png')
    expect(source.valueOf('dir::project::art')).toBeNull()
    expect(source.valueOf('scope::project')).toBeNull()
  })

  it('opens the folders that lead to the current value, even inside the output folder', async () => {
    const { source, project } = createSource()
    expect(await source.reveal!('art/heroes/fire.png')).toEqual(['dir::project::art', 'dir::project::art/heroes'])
    expect(source.selectedKeys('art/heroes/fire.png')).toEqual(['file::project::art/heroes/fire.png'])
    expect(project.readDirectory).toHaveBeenCalledTimes(3)

    const exported = createSource(undefined, 'exports/fire.png').source
    await exported.reveal!('exports/fire.png')
    expect(exported.selectedKeys('exports/fire.png')).toEqual(['file::project::exports/fire.png'])
  })

  it('reads every folder once before filtering', async () => {
    const { source, project } = createSource()
    await source.reveal!('')
    await Promise.all([source.loadAll!(), source.loadAll!()])
    await source.loadAll!()
    expect(source.data.items.has('file::project::art/heroes/fire.png')).toBe(true)
    expect(vi.mocked(project.readDirectory).mock.calls.map(([directory]) => directory)).toEqual(['', 'art', 'art/heroes'])
  })

  it('keeps the listed folders while the scopes are replaced', async () => {
    const { source, scopes } = createSource()
    await source.reveal!('')
    const next = createScope('project', '', { '': [file('new.png')] })
    scopes.value = [next]
    await flushPromises()
    expect(source.data.children.get('scope::project')).toEqual(['file::project::new.png'])
  })

  it('allows picking folders when the target is a directory', async () => {
    const { source } = createSource({ target: 'directory' })
    await source.reveal!('')
    expect(source.valueOf('dir::project::art')).toBe('art')
  })
})
