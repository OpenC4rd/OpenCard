import { beforeEach, describe, expect, it, vi } from 'vitest'

const files = vi.hoisted(() => new Map<string, string>())
vi.mock('../workspace/services/fileSystemService', () => ({
  fileSystemService: {
    readFile: async (path: string) => {
      if (!files.has(path)) throw new Error('No such file')
      return files.get(path)
    },
  },
}))

import { createCardRenderResourceContext } from '../card-rendering/cardRenderResources'
import { EMPTY_PROJECT_ICON_CATALOG } from '../workspace/services/projectIconCatalog'
import { createDefaultOpenCardContent } from '../workspace/store/editorSessionManager'
import { createDocumentTools } from './documentTools'
import type { McpHost } from './mcpHost'

const host = {
  sessions: { value: [] },
  project: {
    projectPath: { value: '/game' },
    resolveProjectPath: (path: string) => `/game/${path}`,
    readFile: async (path: string) => files.get(`/game/${path}`)!,
    saveFile: async (path: string, content: string) => { files.set(`/game/${path}`, content) },
    renderEnvironment: { value: createCardRenderResourceContext({ projectIconCatalog: EMPTY_PROJECT_ICON_CATALOG }) },
    projectResourceEnvironment: { value: {} },
    projectDictionary: { value: null },
  },
} as unknown as McpHost
const edit = async (args: Record<string, unknown>) =>
  (await createDocumentTools(host).find(tool => tool.name === 'edit_document')!.run({ path: 'a.ocdocument', ...args })).data as {
    cardCount: number
    problems: { where: string; cards: string[] }[]
  }

describe('edit_document', () => {
  beforeEach(() => {
    files.clear()
    files.set('/game/a.ocdocument', createDefaultOpenCardContent('a.ocdocument'))
  })

  it('takes the operations from a file', async () => {
    files.set('/tmp/ops.json', JSON.stringify([{ op: 'put_cards', cards: [{ id: 'ace', name: 'Ace' }, { id: 'two', name: 'Two' }] }]))
    expect(await edit({ operationsFile: '/tmp/ops.json' })).toMatchObject({ cardCount: 2 })
    expect(JSON.parse(files.get('/game/a.ocdocument')!).instances).toHaveLength(2)
    await expect(edit({ operationsFile: '/tmp/none.json' })).rejects.toThrow('/tmp/none.json')
    await expect(edit({})).rejects.toThrow('either')
  })

  it('reports a problem only for the change that caused it', async () => {
    const title = { op: 'add_block', parent: 'front', type: 'text-block', id: 'title', fields: { content: '{{self:nope}}' } }
    expect((await edit({ operations: [title] })).problems).toHaveLength(1)
    expect((await edit({ operations: [{ op: 'add_card', id: 'ace', name: 'Ace' }] })).problems).toEqual([])
    const broken = { op: 'set_card', id: 'ace', data: { title: { content: '{{self:other}}' } } }
    expect((await edit({ operations: [broken] })).problems).toEqual([expect.objectContaining({ cards: ['ace'] })])
  })
})
