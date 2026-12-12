import type { OcActionBarItem } from '../../shared/ui/action/action.types'
import { VIEWPORT_ZOOM_STEP, type ViewportKeyActions } from '../../shared/ui/viewport/viewportNavigation'

export type OcViewportToolbarLabels = {
  zoomOut: string
  scale: string
  fit: string
  zoomIn: string
}

/** `scale` 为 1 即 100%；还量不出来时传 null。 */
export function createViewportToolbarItems(
  scale: number | null,
  labels: OcViewportToolbarLabels,
): OcActionBarItem[] {
  return [
    { key: 'viewport.zoom-out', icon: 'mdiMagnifyMinusOutline', title: labels.zoomOut },
    { type: 'input', key: 'viewport.scale', value: scale === null ? '…' : `${Math.round(scale * 100)}%`, title: labels.scale, width: 7 },
    { key: 'viewport.fit', icon: 'mdiFitToScreenOutline', title: labels.fit },
    { key: 'viewport.zoom-in', icon: 'mdiMagnifyPlusOutline', title: labels.zoomIn },
  ]
}

/** 同时接操作条的 select 和 change；不是画布缩放的项返回 false。认不出的比例不改动画布。 */
export function handleViewportToolbar(
  { key, value }: { key: string, value?: string },
  scale: number | null,
  actions: Pick<ViewportKeyActions, 'zoomBy' | 'reset'>,
): boolean {
  if (key === 'viewport.zoom-out') actions.zoomBy(1 / VIEWPORT_ZOOM_STEP)
  else if (key === 'viewport.zoom-in') actions.zoomBy(VIEWPORT_ZOOM_STEP)
  else if (key === 'viewport.fit') actions.reset()
  else if (key === 'viewport.scale') {
    const percent = Number.parseFloat(value ?? '')
    if (scale && percent > 0) actions.zoomBy(percent / 100 / scale)
  } else return false
  return true
}
