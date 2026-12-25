/**
 * 把一张牌写成物体定义（`.ocobject` 文件夹里的 `object.json`）：面的大小取成品尺寸，槽位取槽位块在卡面上的外接矩形，
 * 再记下它从哪张牌来、当时是什么样子。格式见 docs/联机物体结构.md。
 */
import { amountOf } from '../../entities/card/instance'
import type { CardDocument, CardFaceKey, CardInstanceRecord } from '../../entities/card/model'
import type { OcobjectFile } from '../../entities/ocstate/ocobject'
import { isOcstateName, type OcstateLayoutSlot, type OcstateObject } from '../../entities/ocstate/ocstate'
import { sha256Hex } from '../../shared/model/hash'
import { createCanvasAssetStore } from '../card-rendering/painter/canvasAssetStore'
import { layoutCardScene } from '../card-rendering/painter/layoutCardScene'
import { prepareCardRender, type CardRenderEnvironment, type PreparedCardRender } from '../card-rendering/renderPipeline'

/** 毫米留三位小数，去掉浮点误差的尾巴。 */
const millimeters = (value: number): number => Math.round(value * 1000) / 1000

/** 一份文档能导出的物体：有卡牌时母版只是模板，不是桌上的东西；没有卡牌的（比如桌面）自己就是一个，用 null 表示。 */
export function objectInstances({ instances }: CardDocument): (CardInstanceRecord | null)[] {
  return instances.length ? instances.filter(instance => instance.excludeFromExport !== 'true') : [null]
}

/** 画面上看不出来的字段；其中 id 有的还是读取时临时生成的。 */
const UNSEEN = new Set(['id', 'name', 'notes'])

/** 一张牌现在的样子，画面、槽位和数量都没变就相同。水印和图片格式是导出配置的事，不算；引用的图片换了内容认不出来。 */
export async function cardFingerprint(
  document: CardDocument,
  instance: CardInstanceRecord | null,
  environment: Readonly<CardRenderEnvironment>,
): Promise<string> {
  const { faces } = prepareCardRender({
    document: { ...document, bleed: '0' }, instance, environment, resourceRootPath: null, sourceFilePath: null,
  }).document
  const seen = JSON.stringify([amountOf(instance), faces], (key, value: unknown) => (UNSEEN.has(key) ? undefined : value))
  return (await sha256Hex(seen)).slice(0, 16)
}

/** `images` 是要写出的面和它的图片路径（相对 `object.json`）；槽位名不合法或同一面重复时返回那个名字。 */
export async function createObjectFile(
  { document, resources }: Pick<PreparedCardRender, 'document' | 'resources'>,
  images: readonly (readonly [CardFaceKey, string])[],
  { source, amount }: Pick<OcobjectFile, 'source' | 'amount'>,
): Promise<{ text: string } | { invalidSlot: string }> {
  const assets = createCanvasAssetStore()
  const object: Required<OcstateObject> = { slots: {}, faces: {} }
  for (const [faceKey, image] of images) {
    const place = () => layoutCardScene(document.faces[faceKey], { resourceContext: resources, assets })
    let scene = place()
    const blocks = [...scene.nodeMap.values()].map(node => node.block)
    // 槽位的位置可能取决于图片和文字有多大，要等图片和字体读到
    if (blocks.some(({ type }) => type === 'slot-block')
      && blocks.some(({ type, width, height }) => (type === 'image-block' || type === 'text-block') && !(width && height))) {
      await assets.preloadSceneAssets(scene, resources)
      scene = place()
    }
    const seen = new Set<string>()
    const layout: Record<string, OcstateLayoutSlot> = {}
    for (const { block, visible, worldAabb } of scene.nodeMap.values()) {
      if (block.type !== 'slot-block') continue
      const name = block.slot
      if (!isOcstateName(name) || seen.has(name)) return { invalidSlot: name || block.name }
      seen.add(name)
      // 两面写得不一样时取更严的，免得有一面忘了写就露出来
      const views = [block.view, object.slots[name]?.view]
      const view = (['hidden', 'count'] as const).find(level => views.includes(level))
      object.slots[name] = { ...(view && { view }) }
      // 隐藏的槽位仍然存在，只是这一面不露出来。
      if (!visible) continue
      layout[name] = {
        x: millimeters(worldAabb.x), y: millimeters(worldAabb.y),
        w: millimeters(worldAabb.width), h: millimeters(worldAabb.height),
        ...(block.arrange !== 'stack' && { arrange: block.arrange }),
      }
    }
    object.faces[faceKey] = { w: scene.width, h: scene.height, image, ...(seen.size > 0 && { layout }) }
  }
  return { text: `${JSON.stringify({ format: 'ocobject', version: 1, source, amount, ...object }, null, 2)}\n` }
}
