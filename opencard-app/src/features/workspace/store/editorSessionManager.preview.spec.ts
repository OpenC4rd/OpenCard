import { expect, it, vi } from 'vitest'

vi.mock('./projectStore', () => ({
  useProjectStore: () => ({ projectPath: { value: '/project' }, readFile: async () => '{}', saveFile: vi.fn() }),
}))
vi.mock('../../../components/editors/MonacoEditor.vue', () => ({ default: {} }))

import { createEditorSessionManager } from './editorSessionManager'

const opened = (store: ReturnType<typeof createEditorSessionManager>) => (
  store.sessions.value.map(({ state }) => `${state.name}${state.isPreview ? '*' : ''}`)
)

it('replaces the previous preview and keeps files that were opened for good', async () => {
  const store = createEditorSessionManager()
  await store.open('/project/a.json')
  await store.open('/project/b.json', { preview: true })
  await store.open('/project/c.json', { preview: true })
  expect(opened(store)).toEqual(['a.json', 'c.json*'])

  await store.open('/project/a.json', { preview: true })
  expect(store.activeSession.value?.state.name).toBe('a.json')
  await store.open('/project/d.json', { preview: true })
  expect(opened(store)).toEqual(['a.json', 'd.json*'])

  await store.open('/project/d.json')
  expect(opened(store)).toEqual(['a.json', 'd.json'])
})

it('does not leave a preview behind when a later click wins', async () => {
  const store = createEditorSessionManager()
  await Promise.all([store.open('/project/a.json', { preview: true }), store.open('/project/b.json', { preview: true })])
  expect(opened(store)).toEqual(['b.json*'])
})
