/** 批量编辑一份卡牌文档：要么全部做完，要么在第一处错误停下，原文档不变。 */
import { inheritFrom, stopInheriting } from '../card-designer/cdeInstanceInheritance'
import { countCombinations, createCard, createCombinedCard, listCombinations, MAX_COMBINATIONS } from '../card-designer/cdeCardCombination'
import { isInstanceBlockFieldOverridable } from '../../entities/card/instance'
import {
  createBlock,
  createBlockAdditionalField,
  deleteBlockProperty,
  isCardStoredValue,
  removeBlockAdditionalFieldDefinition,
  type AdditionalFieldDefinition,
  type CardBlock,
  type CardDocument,
  type CardInstanceRecord,
  type CardStoredValue,
  type CustomBlock,
  type FlowContainerLocationInfo,
  type SimpleContainerLocationInfo,
} from '../../entities/card/model'
import {
  acceptsPropertyBinding,
  additionalFieldTypes,
  getPropertyAllowedValues,
  getPropertyValueKind,
  getTypePropertyEditorSchema,
  resolvePropertyEditorSchema,
  type EditorPropertyDefinition,
} from '../../entities/card/schema'
import { createSlotNamer } from '../../entities/card/slots'
import {
  addBlockToContainer,
  buildParentLookup,
  findCardBlockInDocument,
  isBlockContainer,
  removeBlockFromContainer,
  visitCardBlockTree,
  type BlockContainer,
} from '../../entities/card/tree'
import { isRecord } from '../../shared/model/record'
import { findSchemaProblem, McpToolError, objectSchema, type McpSchema } from './mcpTool'

export const BLOCK_TYPES = [
  'text-block',
  'image-block',
  'qrcode-block',
  'shape-block',
  'slot-block',
  'simple-container-block',
  'flow-container-block',
  'custom-block',
] as const satisfies readonly CardBlock['type'][]

type Fields = Readonly<Record<string, EditorPropertyDefinition>>
type Values = Record<string, unknown>
type BlockLocation = SimpleContainerLocationInfo | FlowContainerLocationInfo
type BlockSpec = { type: CardBlock['type']; id?: string; fields?: Values; location?: Values; index?: number; children?: BlockSpec[] }
type CardValues = {
  name?: string
  amount?: unknown
  excludeFromExport?: boolean
  extends?: string[]
  data?: Record<string, Values>
  reset?: Record<string, string[]>
}

export type CardOperationContext = {
  /** 自定义块开放出来的属性，由它的来源文件决定。 */
  publicFields?: (block: CustomBlock) => Fields
}

const ID_PATTERN = /^[A-Za-z0-9_-]+$/
const FACE_KEYS = ['front', 'back'] as const

/** 只有应用自己管的字段不让直接写。 */
function isEditable(definition: EditorPropertyDefinition): boolean {
  return !definition.isReadonly && !definition.nonOverridable && getPropertyValueKind(definition) !== 'object'
}

export function editableFields(fields: Fields): Fields {
  return Object.fromEntries(Object.entries(fields).filter(([, definition]) => isEditable(definition)))
}

function storedValue(label: string, definition: EditorPropertyDefinition, input: unknown): CardStoredValue {
  const value = typeof input === 'number' || typeof input === 'boolean' ? String(input) : input
  if (!isCardStoredValue(value)) throw new McpToolError(`${label} must be a string`)
  if (typeof value !== 'string') {
    if (definition.fieldType.endsWith('[]')) return value
    throw new McpToolError(`${label} must be a string`)
  }
  if (value.includes('{{')) {
    if (acceptsPropertyBinding(definition)) return value
    throw new McpToolError(`${label} does not accept {{bindings}}`)
  }
  const allowed = getPropertyAllowedValues(definition)
  if (allowed && !allowed.includes(value))
    throw new McpToolError(`${label} must be one of ${allowed.join(', ')}; got ${JSON.stringify(value)}`)
  if (definition.fieldType === 'boolean' && value !== 'true' && value !== 'false') throw new McpToolError(`${label} must be true or false`)
  if (definition.fieldType === 'number') {
    const number = Number(value)
    if (!value.trim() || !Number.isFinite(number)) throw new McpToolError(`${label} must be a plain number; got ${JSON.stringify(value)}`)
    if (number < (definition.min ?? -Infinity) || number > (definition.max ?? Infinity)) {
      throw new McpToolError(`${label} must be between ${definition.min ?? '-∞'} and ${definition.max ?? '∞'}`)
    }
  }
  return value
}

/** `null` 移除字段，之后按默认值画。 */
function writeFields(label: string, target: object, fields: Fields, values: Values): void {
  const record = target as Record<string, unknown>
  for (const [key, value] of Object.entries(values)) {
    const definition = Object.prototype.hasOwnProperty.call(fields, key) ? fields[key]! : undefined
    if (!definition) throw new McpToolError(`${label} has no field "${key}"; available: ${Object.keys(fields).join(', ')}`)
    if (value !== null) record[key] = storedValue(`${label}.${key}`, definition, value)
    else if (definition.unremovable) throw new McpToolError(`${label}.${key} cannot be removed`)
    else delete record[key]
  }
}

class Editor {
  readonly lookup
  readonly created: string[] = []
  readonly createdCards: CardInstanceRecord[] = []
  private readonly nextSlot

  constructor(
    readonly document: CardDocument,
    private readonly context: CardOperationContext,
  ) {
    this.lookup = buildParentLookup(document)
    this.nextSlot = createSlotNamer(document)
  }

  block(id: string): CardBlock {
    const found = findCardBlockInDocument(this.document, id)
    if (!found) throw new McpToolError(`No block with id "${id}"`)
    return found.block
  }

  card(id: string): CardInstanceRecord {
    const found = this.document.instances.find(card => card.id === id)
    if (!found) throw new McpToolError(`No card with id "${id}"`)
    return found
  }

  container(id: string): BlockContainer {
    const face = FACE_KEYS.find(key => key === id)
    if (face) return this.document.faces[face]
    const block = this.block(id)
    if (!isBlockContainer(block)) throw new McpToolError(`Block "${id}" is a ${block.type} and cannot hold children`)
    return block
  }

  fieldsOf(block: CardBlock): Fields {
    const own = editableFields(resolvePropertyEditorSchema(block as unknown as Record<string, unknown>).fields)
    return block.type === 'custom-block' ? { ...editableFields(this.context.publicFields?.(block) ?? {}), ...own } : own
  }

  setBlockFields(block: CardBlock, values: Values): void {
    const { source, ...rest } = values
    // 换了来源，开放的属性也跟着换，所以先写它
    if (block.type === 'custom-block' && source !== undefined) writeFields(block.id, block, this.fieldsOf(block), { source })
    writeFields(block.id, block, this.fieldsOf(block), block.type === 'custom-block' ? rest : values)
  }

  newId(id: string | undefined): string | undefined {
    if (id === undefined) return undefined
    if (!ID_PATTERN.test(id) || FACE_KEYS.some(face => face === id))
      throw new McpToolError(`"${id}" cannot be used as an id; use letters, digits, - and _`)
    if (this.lookup.has(id) || this.document.instances.some(card => card.id === id)) throw new McpToolError(`Id "${id}" is already used`)
    return id
  }

  location(container: BlockContainer, values: Values | undefined, current?: BlockLocation): BlockLocation | undefined {
    const type = container.type === 'flow-container-block' ? 'flow-container-location' : 'simple-container-location'
    const kept = current?.type === type ? current : undefined
    if (!values) return kept
    const { index: _index, ...fields } = editableFields(getTypePropertyEditorSchema(type))
    const location = { ...kept, type } as BlockLocation
    writeFields(`location in ${container.type}`, location, fields, values)
    return location
  }

  addBlock(container: BlockContainer, spec: BlockSpec): void {
    const id = this.newId(spec.id)
    const block = createBlock(spec.type as 'text-block', id ? { id } : {}) as CardBlock
    // 界面里新建的块带一个初始大小；这里没写就是没写，按内容撑开
    for (const side of ['width', 'height']) deleteBlockProperty(block, side)
    if (block.type === 'slot-block') block.slot = this.nextSlot()
    this.setBlockFields(block, spec.fields ?? {})
    if (spec.children && !isBlockContainer(block)) throw new McpToolError(`A ${spec.type} cannot hold children`)
    addBlockToContainer(container, block, this.lookup, this.location(container, spec.location), spec.index)
    this.created.push(block.id)
    for (const child of spec.children ?? []) {
      const problem = findSchemaProblem(BLOCK_SPEC, child, `${block.id}.children`)
      if (problem) throw new McpToolError(problem)
      this.addBlock(block as BlockContainer, child)
    }
  }

  moveBlock(id: string, parent: string | undefined, location: Values | undefined, index: number | undefined): void {
    const block = this.block(id)
    const source = this.lookup.get(id)!
    const target = parent === undefined ? source : this.container(parent)
    visitCardBlockTree(block, inner => {
      if (inner.id === parent) throw new McpToolError(`Block "${id}" cannot be moved into itself`)
    })
    const previousIndex = source.children.findIndex(child => child.block.id === id)
    const next = this.location(target, location, source.children[previousIndex]!.location)
    removeBlockFromContainer(source, id, this.lookup)
    addBlockToContainer(target, block, this.lookup, next, index ?? (target === source ? previousIndex : undefined))
  }

  removeBlock(id: string): void {
    this.block(id)
    const removed = removeBlockFromContainer(this.lookup.get(id)!, id, this.lookup)!
    visitCardBlockTree(removed, block => {
      for (const card of this.document.instances) delete card.data[block.id]
      delete this.document.dataTable?.blocks[block.id]
    })
  }

  insertCards(cards: readonly CardInstanceRecord[], index = this.document.instances.length): void {
    this.document.instances.splice(index, 0, ...cards)
    this.document.dataTable?.exportInstanceIds?.push(...cards.map(card => card.id))
    this.createdCards.push(...cards)
  }

  setCard(card: CardInstanceRecord, values: CardValues): void {
    const { data = {}, reset = {}, extends: parents, ...own } = values
    writeFields(`card "${card.id}"`, card, editableFields(getTypePropertyEditorSchema('card-instance')), own)
    if (parents) {
      delete card.extends
      for (const parent of parents) {
        if (!inheritFrom(this.document, card, [this.card(parent).id])) {
          throw new McpToolError(`Card "${card.id}" cannot extend "${parent}": it is a duplicate or would form a cycle`)
        }
      }
    }
    for (const [blockId, keys] of Object.entries(reset)) {
      for (const key of keys) delete card.data[blockId]?.[key]
    }
    for (const [blockId, overrides] of Object.entries(data)) {
      const block = this.block(blockId)
      const fields = this.fieldsOf(block)
      const target = (card.data[blockId] ??= {})
      for (const [key, value] of Object.entries(overrides)) {
        const definition =
          isInstanceBlockFieldOverridable(key) && Object.prototype.hasOwnProperty.call(fields, key) ? fields[key] : undefined
        if (!definition)
          throw new McpToolError(
            `Block "${blockId}" has no field "${key}" that cards can override; available: ` +
            `${Object.keys(fields).filter(isInstanceBlockFieldOverridable).join(', ')}`,
          )
        target[key] = value === null ? null : storedValue(`card "${card.id}" ${blockId}.${key}`, definition, value)
      }
    }
    for (const [blockId, overrides] of Object.entries(card.data)) if (Object.keys(overrides).length === 0) delete card.data[blockId]
  }

  /** 脚本能反复跑：写到的卡牌整张换成给的内容，没有的新建。父卡可以排在后面，所以先建齐再填。 */
  putCards(cards: readonly (CardValues & { id: string; name: string })[], removeOthers: boolean): void {
    const ids = new Set(cards.map(card => card.id))
    if (ids.size < cards.length) throw new McpToolError('Every card needs its own id')
    if (removeOthers) this.removeCards(this.document.instances.filter(card => !ids.has(card.id)).map(card => card.id))
    const existing = new Set(this.document.instances.map(card => card.id))
    const targets = cards.map(({ id, name }) => {
      if (!existing.has(id)) this.newId(id)
      return { ...createCard(name), id }
    })
    const replaced = new Map(targets.map(card => [card.id, card]))
    this.document.instances = this.document.instances.map(card => replaced.get(card.id) ?? card)
    this.insertCards(targets.filter(card => !existing.has(card.id)))
    cards.forEach(({ id: _id, ...card }, position) => this.setCard(targets[position]!, card))
    if (removeOthers) this.document.instances = targets
  }

  removeCards(ids: readonly string[]): void {
    const removed = new Set(ids.map(id => this.card(id).id))
    this.document.instances = this.document.instances.filter(card => !removed.has(card.id))
    for (const card of this.document.instances) stopInheriting(card, removed)
    const table = this.document.dataTable
    if (table?.exportInstanceIds) table.exportInstanceIds = table.exportInstanceIds.filter(id => !removed.has(id))
  }

  combineCards(columns: readonly (readonly string[])[], excludeSources: boolean): void {
    const sources = columns.map(column => column.map(id => this.card(id)))
    if (countCombinations(sources) > MAX_COMBINATIONS) throw new McpToolError(`At most ${MAX_COMBINATIONS} combinations at a time`)
    this.insertCards(
      listCombinations(this.document.instances, sources)
        .filter(combination => !combination.exists)
        .map(({ cards }) => createCombinedCard(cards, this.document.instances)),
    )
    if (excludeSources) for (const card of sources.flat()) card.excludeFromExport = 'true'
  }
}

const text: McpSchema = { type: 'string' }
const flag: McpSchema = { type: 'boolean' }
const index: McpSchema = {
  type: 'integer',
  minimum: 0,
  description: 'Position among siblings; later siblings paint on top. Omit to append.',
}
const values = (description: string): McpSchema => ({ type: 'object', description })
const FIELDS = values('Field values by name, e.g. {"width":"40mm","content":"Hi"}. null removes a field so its default applies.')
const LOCATION = values('In a face or simple-container-block: {anchor,x,y}. In a flow-container-block: {align}.')

const BLOCK_SPEC = objectSchema(
  {
    type: { type: 'string', enum: BLOCK_TYPES },
    id: { type: 'string', description: 'Optional id of your choice, usable by later operations.' },
    fields: FIELDS,
    location: LOCATION,
    index,
    children: { type: 'array', description: 'Nested blocks of the same shape; containers only.', items: { type: 'object' } },
  },
  ['type'],
)

const CARD_FIELDS = {
  name: text,
  amount: { type: ['string', 'number'], description: 'Copies of this card in the deck.' },
  excludeFromExport: flag,
  extends: {
    type: 'array',
    items: text,
    description: 'Card ids whose overrides are layered underneath, later ones win. Replaces the list.',
  },
  data: {
    type: 'object',
    additionalProperties: { type: 'object' },
    description: 'Overrides merged into the card: {"<blockId>":{"<field>":value}}. null forces the field default.',
  },
  reset: {
    type: 'object',
    additionalProperties: { type: 'array', items: text },
    description: 'Overrides to drop so the card follows the blueprint again: {"<blockId>":["<field>"]}.',
  },
} satisfies Record<string, McpSchema>

type Operation = { description: string; schema: McpSchema; apply: (editor: Editor, args: Record<string, unknown>) => void }

function operation<Args>(
  description: string,
  properties: Record<string, McpSchema>,
  required: readonly (keyof Args & string)[],
  apply: (editor: Editor, args: Args) => void,
): Operation {
  return { description, schema: objectSchema(properties, required), apply: (editor, args) => apply(editor, args as Args) }
}

const OPERATIONS: Readonly<Record<string, Operation>> = {
  set_document: operation<{ fields: Values }>(
    'Set document fields: name, description, notes, version, width, height, bleed, borderRadius (corner radius; all in mm) and dpi.',
    { fields: FIELDS },
    ['fields'],
    ({ document }, { fields: { dpi, ...rest } }) => {
      const fields = editableFields(getTypePropertyEditorSchema('card-document'))
      writeFields('document', document, fields, rest)
      if (dpi === null) delete document.dpi
      else if (dpi !== undefined) document.dpi = Number(storedValue('document.dpi', fields.dpi!, dpi))
    },
  ),
  set_face: operation<{ face: 'front' | 'back'; fields: Values }>(
    'Set fields of a card face, e.g. background color.',
    { face: { type: 'string', enum: FACE_KEYS }, fields: FIELDS },
    ['face', 'fields'],
    ({ document }, { face, fields }) =>
      writeFields(face, document.faces[face], editableFields(getTypePropertyEditorSchema('card-face')), fields),
  ),
  add_block: operation<BlockSpec & { parent: string }>(
    'Add a block to a face or container, optionally with nested children.',
    { parent: { type: 'string', description: '"front", "back" or a container block id.' }, ...BLOCK_SPEC.properties },
    ['parent', 'type'],
    (editor, { parent, ...spec }) => editor.addBlock(editor.container(parent), spec),
  ),
  set_block: operation<{ id: string; fields?: Values; location?: Values }>(
    'Change a blueprint block; every card without its own override follows.',
    { id: text, fields: FIELDS, location: LOCATION },
    ['id'],
    (editor, { id, fields, location }) => {
      editor.setBlockFields(editor.block(id), fields ?? {})
      if (location) editor.moveBlock(id, undefined, location, undefined)
    },
  ),
  move_block: operation<{ id: string; parent?: string; location?: Values; index?: number }>(
    'Move a block to another container or layer position.',
    { id: text, parent: text, location: LOCATION, index },
    ['id'],
    (editor, { id, parent, location, index }) => editor.moveBlock(id, parent, location, index),
  ),
  remove_block: operation<{ id: string }>(
    'Remove a block, its children and every card override of them.',
    { id: text },
    ['id'],
    (editor, { id }) => editor.removeBlock(id),
  ),
  add_field: operation<{
    id: string
    key: string
    title?: string
    fieldType: AdditionalFieldDefinition['fieldType']
    options?: string[]
    value?: unknown
  }>(
    'Add a custom field to a block. It is not drawn; other fields read it with {{self:key}} or {{parent:key}}, which ' +
    'makes it handy card data.',
    {
      id: text,
      key: text,
      title: text,
      fieldType: { type: 'string', enum: additionalFieldTypes },
      options: { type: 'array', items: text, description: 'Allowed values, for fieldType string.' },
      value: { description: 'Blueprint value.' },
    },
    ['id', 'key', 'fieldType'],
    (editor, { id, key, title, fieldType, options, value }) => {
      const block = editor.block(id)
      const error = createBlockAdditionalField(block, key, {
        fieldType,
        ...(title ? { title } : {}),
        ...(options ? { options } : {}),
      } as AdditionalFieldDefinition)
      if (error) throw new McpToolError(`Cannot add field "${key}" to "${id}": ${error}`)
      if (value !== undefined) editor.setBlockFields(block, { [key.trim()]: value })
    },
  ),
  remove_field: operation<{ id: string; key: string }>(
    'Remove a custom field and its card overrides.',
    { id: text, key: text },
    ['id', 'key'],
    (editor, { id, key }) => {
      if (!removeBlockAdditionalFieldDefinition(editor.document, editor.block(id), key))
        throw new McpToolError(`Block "${id}" has no custom field "${key}"`)
    },
  ),
  add_card: operation<CardValues & { name: string; id?: string; index?: number }>(
    'Add a card that follows the blueprint except for its overrides.',
    { ...CARD_FIELDS, id: text, index },
    ['name'],
    (editor, { id, index, ...card }) => {
      const created = createCard(card.name)
      created.id = editor.newId(id) ?? created.id
      editor.insertCards([created], index)
      editor.setCard(created, card)
    },
  ),
  set_card: operation<CardValues & { id: string }>(
    'Change a card; data is merged into its existing overrides.',
    { id: text, ...CARD_FIELDS },
    ['id'],
    (editor, { id, ...card }) => editor.setCard(editor.card(id), card),
  ),
  put_cards: operation<{ cards: (CardValues & { id: string; name: string })[]; removeOthers?: boolean }>(
    'Write many cards at once: each is created, or replaced completely if its id exists. Safe to run again after fixing the ' +
    'data. Cards may extend others in the same list.',
    {
      cards: { type: 'array', minItems: 1, items: objectSchema({ id: text, ...CARD_FIELDS }, ['id', 'name']) },
      removeOthers: { type: 'boolean', description: 'Also remove every card not listed and follow the order of the list.' },
    },
    ['cards'],
    (editor, { cards, removeOthers }) => editor.putCards(cards, removeOthers ?? false),
  ),
  move_card: operation<{ id: string; index: number }>('Reorder a card.', { id: text, index }, ['id', 'index'], (editor, { id, index }) => {
    const moved = editor.card(id)
    const rest = editor.document.instances.filter(card => card !== moved)
    rest.splice(index, 0, moved)
    editor.document.instances = rest
  }),
  remove_cards: operation<{ ids: string[] }>(
    'Remove cards.',
    { ids: { type: 'array', items: text, minItems: 1 } },
    ['ids'],
    (editor, { ids }) => editor.removeCards(ids),
  ),
  combine_cards: operation<{ columns: string[][]; excludeSources?: boolean }>(
    'Multiply groups of cards: one new card per combination, extending one card of each group. Its amount is ' +
    'the product of their amounts. Existing combinations are skipped.',
    {
      columns: {
        type: 'array',
        minItems: 2,
        items: { type: 'array', items: text, minItems: 1 },
        description: 'Groups of card ids, e.g. suits and ranks.',
      },
      excludeSources: { type: 'boolean', description: 'Leave the source cards out of exports.' },
    },
    ['columns'],
    (editor, { columns, excludeSources }) => editor.combineCards(columns, excludeSources ?? false),
  ),
  set_table_columns: operation<{ blocks: Record<string, string[]> }>(
    'Choose which block fields the data table shows. Replaces the selection.',
    { blocks: { type: 'object', additionalProperties: { type: 'array', items: text }, description: '{"<blockId>":["<field>"]}' } },
    ['blocks'],
    (editor, { blocks }) => {
      for (const id of Object.keys(blocks)) editor.block(id)
      editor.document.dataTable = { ...editor.document.dataTable, blocks }
    },
  ),
}

export const OPERATIONS_SCHEMA: McpSchema = {
  type: 'array',
  minItems: 1,
  description: 'Applied in order, all or nothing.',
  items: {
    type: 'object',
    anyOf: Object.entries(OPERATIONS).map(([op, { description, schema }]) => ({
      ...schema,
      description,
      properties: { ...schema.properties, op: { const: op } },
      required: ['op', ...(schema.required ?? [])],
    })),
  },
}

/** 一个操作新建了什么：块只有 id，卡牌带上名称和数量，生成组合后不用再读一遍文档来对。 */
export type CreatedItems = { operation: number; blocks?: string[]; cards?: { id: string; name: string; amount: string }[] }

/** 返回改好的新文档，以及每个操作新建的块和卡牌。 */
export function applyCardOperations(
  source: CardDocument,
  operations: readonly unknown[],
  context: CardOperationContext = {},
): { document: CardDocument; created: CreatedItems[] } {
  const document = structuredClone(source)
  document.instances ??= []
  const created: CreatedItems[] = []
  const editor = new Editor(document, context)
  for (const [position, input] of operations.entries()) {
    const { op, ...args } = isRecord(input) ? input : {}
    const name = String(op)
    const definition = Object.prototype.hasOwnProperty.call(OPERATIONS, name) ? OPERATIONS[name]! : undefined
    try {
      if (!definition) throw new McpToolError(`unknown op "${name}"; use ${Object.keys(OPERATIONS).join(', ')}`)
      const problem = findSchemaProblem(definition.schema, args, name)
      if (problem) throw new McpToolError(problem)
      definition.apply(editor, args)
    } catch (error) {
      if (!(error instanceof McpToolError)) throw error
      throw new McpToolError(`operations[${position}]: ${error.message}. Nothing was changed.`)
    }
    const blocks = editor.created.splice(0)
    const cards = editor.createdCards.splice(0).map(({ id, name, amount }) => ({ id, name, amount }))
    if (blocks.length > 0) created.push({ operation: position, blocks })
    if (cards.length > 0) created.push({ operation: position, cards })
  }
  return { document, created }
}
