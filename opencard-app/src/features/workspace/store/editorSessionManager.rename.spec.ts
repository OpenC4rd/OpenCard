import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ disk: '', readFile: vi.fn(), saveFile: vi.fn() }))
vi.mock('./projectStore', () => ({
  useProjectStore: () => ({ projectPath: { value: '/project' }, readFile: mocks.readFile, saveFile: mocks.saveFile }),
}))
vi.mock('../../../components/editors/MonacoEditor.vue', () => ({ default: {} }))

import { editorHistoryManager } from '../../editor-runtime/history/editorHistoryManager'
import { createEditorSessionManager } from './editorSessionManager'

describe('renaming an open file to another type', () => {
  beforeEach(() => {
    mocks.disk = 'on disk'
    mocks.readFile.mockReset().mockImplementation(async () => mocks.disk)
    mocks.saveFile.mockReset().mockImplementation(async (_path: string, content: string) => { mocks.disk = content; return content })
  })

  it('reads a file that was opened without content before it can be saved', async () => {
    const store = createEditorSessionManager()
    const session = await store.open('/project/a.png')
    store.remapSessionPaths('/project/a.png', '/project/a.txt')
    await session.save()
    expect(mocks.disk).toBe('on disk')
    expect(session.state).toMatchObject({ editorId: 'monaco', draftContent: 'on disk', isDirty: false })
    expect(session.canUndo.value).toBe(false)
  })

  it('never writes when that read fails', async () => {
    const store = createEditorSessionManager()
    const session = await store.open('/project/a.png')
    mocks.readFile.mockRejectedValue(new Error('unreadable'))
    store.remapSessionPaths('/project/a.png', '/project/a.txt')
    await expect(session.save()).resolves.toBe('skipped')
    expect(mocks.saveFile).not.toHaveBeenCalled()
  })

  it('follows the new editor, keeping unsaved edits and later ones', async () => {
    const store = createEditorSessionManager()
    const session = await store.open('/project/a.ocdocument')
    session.updateContent('mine')
    store.remapSessionPaths('/project/a.ocdocument', '/project/a.json')
    expect(editorHistoryManager.kind(session.state.id)).toBe('monaco')
    expect(session.state).toMatchObject({ draftContent: 'mine', isDirty: true })
    session.updateContent('later')
    await session.save()
    expect(mocks.disk).toBe('later')

    store.remapSessionPaths('/project/a.json', '/project/a.ocdocument')
    session.updateContent('undoable')
    await session.undo()
    expect(session.state).toMatchObject({ draftContent: 'later', isDirty: false })
  })
})
