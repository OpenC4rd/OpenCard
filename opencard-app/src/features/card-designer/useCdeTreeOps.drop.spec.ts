import { computed, ref, shallowRef } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { createBlock, createCardFace, type CardBlock, type CardDocument } from '../../entities/card/model'
import { buildParentLookup } from '../../entities/card/tree'
import { useCdeTreeOps } from './useCdeTreeOps'

const location = (id: string) => ({ id: `at-${id}`, type: 'simple-container-location' as const, anchor: 'lt' as const, x: '0', y: '0' })
const place = (block: CardBlock) => ({ block, location: location(block.id) })

function setup() {
  const box = createBlock('simple-container-block', { id: 'box', name: 'box' })
  box.children = [place(createBlock('text-block', { id: 'inner', name: 'inner' }))]
  const face = createCardFace({ id: 'front' })
  face.children = [
    place(createBlock('text-block', { id: 'a', name: 'a' })), place(createBlock('text-block', { id: 'b', name: 'b' })), place(box),
  ]
  const markDocumentChanged = vi.fn()
  const revision = ref(0)
  const state = useCdeTreeOps({
    activeFace: shallowRef(face), documentRevision: revision, parentLookup: shallowRef(buildParentLookup({ faces: { front: face } } as unknown as CardDocument)),
    selectedBlockKeys: ref([]), canvasHiding: { hiddenBlockIds: computed(() => new Set<string>()), setBlockHidden: vi.fn() }, getDefaultBlockName: type => type,
    translate: (key, parameters) => `${key.split('.').pop()}:${parameters?.name ?? ''}`,
    refreshDocumentState: () => { revision.value += 1 }, markDocumentChanged,
  })
  return { state, markDocumentChanged, order: () => face.children.map(child => child.block.id), inBox: () => box.children.map(child => child.block.id) }
}

describe('useCdeTreeOps drop', () => {
  it('does what the hint says', () => {
    const { state, order, inBox } = setup()
    const move = { keys: ['a', 'b'], targetKey: 'box', position: 'inside' } as const
    expect(state.resolveBlockDrop(move)).toMatchObject({ label: 'inside:box' })
    state.handleBlockMove(move)
    expect(order()).toEqual(['box'])
    expect(inBox()).toEqual(['inner', 'a', 'b'])

    expect(state.resolveBlockDrop({ keys: ['a'], targetKey: null, position: 'inside' })).toMatchObject({ label: 'toFace:' })
    expect(state.resolveBlockDrop({ keys: ['b'], targetKey: 'inner', position: 'before' })).toMatchObject({ label: 'before:inner' })
  })

  it('refuses non-containers, its own descendants and the place it already holds', () => {
    const { state, markDocumentChanged } = setup()
    expect(state.resolveBlockDrop({ keys: ['a'], targetKey: 'b', position: 'inside' })).toEqual({ denied: 'notContainer:b' })
    expect(state.resolveBlockDrop({ keys: ['box'], targetKey: 'inner', position: 'after' })).toEqual({ denied: 'self:inner' })
    expect(state.resolveBlockDrop({ keys: ['a'], targetKey: 'b', position: 'before' })).toEqual({ denied: 'here:b' })
    state.handleBlockMove({ keys: ['a'], targetKey: 'b', position: 'before' })
    expect(markDocumentChanged).not.toHaveBeenCalled()
  })
})
