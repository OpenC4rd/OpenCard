/** 结构树的眼睛：只在编辑画布上藏起块，存在编辑器视图状态里，不进文档，也不影响预览和导出。 */
import { computed, type Ref } from 'vue'
import type { RenderReadyCardFace } from '../card-rendering/render.types'
import type { CardDesignerSessionView } from './cardDesigner.types'

type UseCdeCanvasHidingOptions = {
  sessionView: Readonly<Ref<CardDesignerSessionView>>
  updateSessionView: (patch: Partial<CardDesignerSessionView>) => void
  getViewFace: () => RenderReadyCardFace | null
}

export type CdeCanvasHiding = Pick<ReturnType<typeof useCdeCanvasHiding>, 'hiddenBlockIds' | 'setBlockHidden'>

export function useCdeCanvasHiding(options: UseCdeCanvasHidingOptions) {
  const hiddenBlockIds = computed<ReadonlySet<string>>(() => new Set(options.sessionView.value.hiddenBlockIds))

  function setBlockHidden(blockId: string, hidden: boolean): void {
    const next = new Set(hiddenBlockIds.value)
    if (hidden) next.add(blockId)
    else next.delete(blockId)
    options.updateSessionView({ hiddenBlockIds: [...next] })
  }

  /** 编辑画布画的卡面；数据表模式看的是成品，不藏。 */
  const canvasFace = computed<RenderReadyCardFace | null>(() => {
    const face = options.getViewFace()
    if (!face || options.sessionView.value.mode === 'data-table' || hiddenBlockIds.value.size === 0) return face
    return { ...face, hiddenBlockIds: hiddenBlockIds.value }
  })

  return { hiddenBlockIds, setBlockHidden, canvasFace }
}
