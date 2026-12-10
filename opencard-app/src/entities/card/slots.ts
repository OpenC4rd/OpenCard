/** 槽位块：导出成物体时的槽位。同名就是同一个槽位，所以正反两面可以各放一个同名的块。 */
import type { CardDocument } from './model'
import { visitCardBlockTree } from './tree'

/** 每次调用给出一个整份文档都没用过的槽位名：`slot-1`、`slot-2`…… */
export function createSlotNamer(document: CardDocument | null | undefined): () => string {
    const used = new Set<string>()
    for (const face of Object.values(document?.faces ?? {})) {
        for (const child of face.children) {
            visitCardBlockTree(child.block, (block) => { if (block.type === 'slot-block') used.add(block.slot) })
        }
    }
    return () => {
        let index = 1
        while (used.has(`slot-${index}`)) index += 1
        used.add(`slot-${index}`)
        return `slot-${index}`
    }
}
