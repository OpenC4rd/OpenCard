import type {
  AlignmentPosition,
  AnchorPosition,
  FlowDirection,
  TextOverflow,
  TextWritingMode,
  VerticalAlignmentPosition,
  CardFaceKey,
} from '../../entities/card/model'
import type { CardPipelineIssue } from './cardPipelineIssue'

export type { AnchorPosition } from '../../entities/card/model'

export type RenderReadyBaseBlock = {
  id: string
  name: string
  notes: string
  visible: boolean
  width: string
  height: string
  borderColor: string
  borderWidth: number
  borderStyle: 'solid' | 'dashed' | 'dotted'
  borderRadius: string
  background: string
  translateX: string
  translateY: string
  scaleX: number
  scaleY: number
  transformAnchor: AnchorPosition
  zIndex: number
  rotation: number
  opacity: number
  [fieldKey: string]: unknown
}

type RenderReadyTextContentBlock = RenderReadyBaseBlock & {
  content: string
  fontSize: string
  fontFamily: string
  fontWeight: 'light' | 'normal' | 'bold'
  color: string
  textAlign: AlignmentPosition
  verticalAlign: VerticalAlignmentPosition
  lineHeight: string
  writingMode: TextWritingMode
  overflow: TextOverflow
}

export type RenderReadyTextBlock = RenderReadyTextContentBlock & {
  type: 'text-block'
}

export type RenderReadyImageBlock = RenderReadyBaseBlock & {
  type: 'image-block'
  source: string
  maskSource: string
  maskFit: 'cover' | 'contain' | 'fill'
  fit: 'cover' | 'contain' | 'fill'
  /** 贴合图像透明度轮廓的外描边与投影；百分比相对块的短边，shadowColor 为空表示无投影。 */
  outlineColor: string
  outlineWidth: string
  shadowColor: string
  shadowBlur: string
  shadowOffsetX: string
  shadowOffsetY: string
}

export type RenderReadyQrCodeBlock = RenderReadyBaseBlock & {
  type: 'qrcode-block'
  content: string
  errorCorrection: 'L' | 'M' | 'Q' | 'H'
  foreground: string
  backgroundColor: string
  quietZone: number
}

export type RenderReadyShapeBlock = RenderReadyBaseBlock & {
  type: 'shape-block'
  shape: 'rectangle' | 'ellipse' | 'line' | 'triangle' | 'diamond'
  fill: string
  stroke: string
  strokeWidth: number
  strokeStyle: 'solid' | 'dashed' | 'dotted'
  strokeAlignment: 'inside' | 'center' | 'outside'
  strokeJoin: 'miter' | 'round' | 'bevel'
  strokeCap: 'butt' | 'round' | 'square'
  strokeMiterLimit: number
}

export type RenderReadySlotBlock = RenderReadyBaseBlock & {
  type: 'slot-block'
  slot: string
  arrange: 'stack' | 'row' | 'free'
  view: 'visible' | 'count' | 'hidden'
}

export type RenderReadySimpleContainerLocation = {
  id: string
  type: 'simple-container-location'
  anchor: AnchorPosition
  x: string
  y: string
}

export type RenderReadyFlowContainerLocation = {
  id: string
  type: 'flow-container-location'
  index: number
  align: AlignmentPosition
}

type RenderReadySimpleContainerChild = {
  block: RenderReadyCardBlock
  location: RenderReadySimpleContainerLocation
}

type RenderReadyFlowContainerChild = {
  block: RenderReadyCardBlock
  location: RenderReadyFlowContainerLocation
}

export type RenderReadySimpleContainerBlock = RenderReadyBaseBlock & {
  type: 'simple-container-block'
  clip: boolean
  children: RenderReadySimpleContainerChild[]
}

export type RenderReadyFlowContainerBlock = RenderReadyBaseBlock & {
  type: 'flow-container-block'
  clip: boolean
  direction: FlowDirection
  gap: string
  children: RenderReadyFlowContainerChild[]
}

export type RenderReadyCustomBlock = RenderReadyBaseBlock & {
  type: 'custom-block'
  id: string
  source: string
  state: 'ready' | 'source-unavailable' | 'limited'
  content: RenderReadySimpleContainerBlock | RenderReadyFlowContainerBlock
}

export type RenderReadyCardBlock =
  | RenderReadyTextBlock
  | RenderReadyImageBlock
  | RenderReadyQrCodeBlock
  | RenderReadyShapeBlock
  | RenderReadySlotBlock
  | RenderReadySimpleContainerBlock
  | RenderReadyFlowContainerBlock
  | RenderReadyCustomBlock

export type RenderReadyCardFace = {
  type: 'card-face'
  id: string
  faceKey: CardFaceKey
  width: number
  height: number
  /** 成品尺寸之外四边外扩的出血；卡面坐标原点仍在成品左上角。 */
  bleed?: number
  /** 成品四角的圆角半径，直角时没有这一项。带出血时画面仍铺满，圆角只体现在成品线上。 */
  borderRadius?: number
  dpi?: number
  background: string
  /** 编辑画布上临时藏起的块：不画也点不中，但照常占位；导出的卡面没有这一项。 */
  hiddenBlockIds?: ReadonlySet<string>
  children: RenderReadySimpleContainerChild[]
}

export type RenderReadyCardDocument = {
  type: 'card-document'
  id: string
  name: string
  version: string
  description: string
  notes: string
  dpi?: number
  faces: Record<CardFaceKey, RenderReadyCardFace>
}

export type RenderParseResult = {
  document: RenderReadyCardDocument
  issues: CardPipelineIssue[]
}
