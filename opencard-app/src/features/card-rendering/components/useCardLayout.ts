/** 组件里算卡面布局：图片和字体是陆续到的，到了以后按内容撑开的块要重新量；`onChange` 供画布跟着重画。 */
import { onBeforeUnmount, onMounted, shallowRef } from 'vue'
import type { CardRenderResourceContext } from '../cardRenderResources'
import type { CardSceneGraph } from '../geometry'
import { createCanvasAssetStore } from '../painter/canvasAssetStore'
import { layoutCardScene } from '../painter/layoutCardScene'
import type { RenderReadyCardFace } from '../render.types'

export function useCardLayout(onChange?: () => void) {
  const assets = createCanvasAssetStore()
  const revision = shallowRef(0)
  function refresh(): void {
    revision.value += 1
    onChange?.()
  }

  assets.onAssetLoaded(refresh)
  onMounted(() => {
    if (typeof document === 'undefined' || !('fonts' in document)) return
    document.fonts?.addEventListener?.('loadingdone', refresh)
    void document.fonts?.ready?.then(refresh)
  })
  onBeforeUnmount(() => {
    if (typeof document !== 'undefined' && 'fonts' in document) document.fonts?.removeEventListener?.('loadingdone', refresh)
    assets.clear()
  })

  /** 在 computed 里调用，素材到了会自动重算。 */
  function layout(face: RenderReadyCardFace, resourceContext: CardRenderResourceContext): CardSceneGraph {
    void revision.value
    return layoutCardScene(face, { resourceContext, assets })
  }
  return { assets, layout }
}
