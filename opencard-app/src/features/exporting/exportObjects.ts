/** 把一张牌写成物体定义（`.ocobject` 文件夹里的 `object.json`）：面的大小取成品尺寸，槽位取槽位块在卡面上的外接矩形。格式见 docs/联机物体结构.md。 */
import type { CardFaceKey } from '../../entities/card/model'
import { isOcstateName, type OcstateLayoutSlot, type OcstateObject } from '../../entities/ocstate/ocstate'
import { computeSceneLayout } from '../card-rendering/geometry'
import type { RenderReadyCardDocument } from '../card-rendering/render.types'

/** 毫米留三位小数，去掉浮点误差的尾巴。 */
const millimeters = (value: number): number => Math.round(value * 1000) / 1000

/** `images` 是要写出的面和它的图片路径（相对 `object.json`）；槽位名不合法或同一面重复时返回那个名字。 */
export function createObjectFile(
  document: RenderReadyCardDocument,
  images: readonly (readonly [CardFaceKey, string])[],
): { text: string } | { invalidSlot: string } {
  const object: Required<OcstateObject> = { slots: {}, faces: {} }
  for (const [faceKey, image] of images) {
    const scene = computeSceneLayout(document.faces[faceKey])
    const seen = new Set<string>()
    const layout: Record<string, OcstateLayoutSlot> = {}
    for (const { block, visible, worldAabb } of scene.nodeMap.values()) {
      if (block.type !== 'slot-block') continue
      const name = block.slot
      if (!isOcstateName(name) || seen.has(name)) return { invalidSlot: name || block.name }
      seen.add(name)
      object.slots[name] = {}
      // 隐藏的槽位仍然存在，只是这一面不露出来。
      if (!visible) continue
      layout[name] = {
        x: millimeters(worldAabb.x), y: millimeters(worldAabb.y),
        w: millimeters(worldAabb.width), h: millimeters(worldAabb.height),
        ...(block.arrange === 'row' && { arrange: 'row' }),
      }
    }
    object.faces[faceKey] = { w: scene.width, h: scene.height, image, ...(seen.size > 0 && { layout }) }
  }
  return { text: `${JSON.stringify({ format: 'ocobject', version: 1, ...object }, null, 2)}\n` }
}
