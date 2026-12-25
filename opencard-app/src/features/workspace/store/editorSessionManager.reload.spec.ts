import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ disk: '', saveFile: vi.fn() }))
vi.mock('./projectStore', () => ({
  useProjectStore: () => ({ projectPath: { value: '/project' }, readFile: async () => mocks.disk, saveFile: mocks.saveFile }),
}))
vi.mock('../../../components/editors/MonacoEditor.vue', () => ({ default: {} }))

import { createEditorSessionManager } from './editorSessionManager'

const card = (name: string) => JSON.stringify({ type: 'card-document', name })

describe('reloading an open file that changed on disk', () => {
  beforeEach(() => {
    mocks.disk = card('old')
    mocks.saveFile.mockReset().mockImplementation(async (_path: string, content: string) => { mocks.disk = content; return content })
  })

  it('follows the file, stays saved and can be undone', async () => {
    const session = await createEditorSessionManager().open('/project/a.ocdocument')
    mocks.disk = card('new')
    await session.reloadFromDisk()
    expect(session.state).toMatchObject({ draftContent: card('new'), savedContent: card('new'), isDirty: false })
    expect(mocks.saveFile).not.toHaveBeenCalled()
    await session.undo()
    expect(session.state).toMatchObject({ draftContent: card('old'), isDirty: true })
  })

  it('ignores its own save', async () => {
    const session = await createEditorSessionManager().open('/project/a.ocdocument')
    session.updateContent(card('mine'))
    await Promise.all([session.save(), session.reloadFromDisk()])
    expect(session.state).toMatchObject({ draftContent: card('mine'), isDirty: false, changedOnDisk: false })
    await session.undo()
    expect(session.state.draftContent).toBe(card('old'))
  })

  it('keeps unsaved edits and marks the conflict until the user saves', async () => {
    const session = await createEditorSessionManager().open('/project/a.ocdocument')
    session.updateContent(card('mine'))
    mocks.disk = card('theirs')
    await session.reloadFromDisk()
    expect(session.state).toMatchObject({ draftContent: card('mine'), isDirty: true, changedOnDisk: true })
    await session.save()
    expect(session.state).toMatchObject({ isDirty: false, changedOnDisk: false })
    expect(mocks.disk).toBe(card('mine'))
  })
})
