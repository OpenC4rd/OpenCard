import { describe, expect, it } from 'vitest'
import { createBlock, createCardFace, type CardDocument } from './model'
import { createSlotNamer } from './slots'

describe('createSlotNamer', () => {
  it('skips names used anywhere in the document, including nested blocks on the other face', () => {
    const place = (block: unknown) => ({ block, location: {} }) as never
    const nested = createBlock('simple-container-block', { children: [place(createBlock('slot-block', { slot: 'slot-2' }))] })
    const document = {
      faces: {
        front: createCardFace({ children: [place(createBlock('slot-block', { slot: 'slot-1' }))] }),
        back: createCardFace({ children: [place(nested)] }),
      },
    } as CardDocument
    const next = createSlotNamer(document)
    expect([next(), next()]).toEqual(['slot-3', 'slot-4'])
  })
})
