/** 给 agent 看的说明：连上时先给一段总览，细节按主题查。字段表直接取自属性定义，不另写一份。 */
import { getPropertyAllowedValues, getTypePropertyEditorSchema, type EditorPropertyDefinition } from '../../entities/card/schema'
import { EXPORT_FILE_VARIABLE_KEYS, EXPORT_PAGE_VARIABLE_KEYS, EXPORT_VARIABLE_KEYS } from '../exporting/exportVariables'
import { createExportProfile, createExportRule, EXPORT_PAPER_SIZES } from '../workspace/model/projectExportProfile'
import { BLOCK_TYPES, editableFields } from './cardOperations'
import { defineTool, type McpTool } from './mcpTool'

export const MCP_INSTRUCTIONS = `OpenCard is a desktop card game design tool. These tools work on the project open in the app. \
Files open in an editor there update live and can be undone; every other change goes straight to disk.

Model
- A project folder holds .ocdocument files (one deck design each), assets, a dictionary for localization and export profiles.
- A document has a blueprint (front and back faces made of blocks) and cards. A card is the blueprint plus its overrides of block \
fields. Put what all cards share in the blueprint and only the differences in cards.
- Cards can extend other cards to layer overrides. In a deck with kinds of cards (factions, types, rarities), never repeat a kind's look \
in each card: make one base card per kind with excludeFromExport, e.g. "base_fire" setting the frame and colors, and let cards extend \
["base_fire","base_rare"] and hold only their own art, cost and text. combine_cards multiplies groups such as suits and ranks, and their \
amounts.
- Give data its own custom fields (add_field) and show it with bindings like {{self:cost}}, so one value can drive several blocks.

Workflow
1. get_project, then read_document or create_document.
2. get_reference topic "fields" before using a block type for the first time; "text" for rich text and bindings.
3. edit_document in batches, then render_cards and look at the images. Fix overflow, contrast and alignment before going on. \
For a whole deck use sheet.
4. For more than a few cards, finish the blueprint, the base cards and a few samples first. Then have a script write a JSON file \
[{"op":"put_cards","removeOthers":true,"cards":[...]}] and pass it as operationsFile; fix the script and run it again as often as needed. \
Do not write .ocdocument files yourself.
5. Localize by moving texts into the dictionary (update_dictionary) and binding {{dictionary:key}}. Register the language of the \
base texts too, with no overrides: languages {"en":{}}. Then render each language.
6. save_export_profile, preview_export, then run_export.

Values are strings with units: lengths "12mm", "8pt" or "50%"; a bare number means mm. Colors "#RRGGBB" or "#RRGGBBAA". A block's \
anchor point (e.g. rb, the right bottom corner) is pinned to the same point of its parent; x and y move it, and for r and b anchors \
positive values go inwards. Image sources are project-relative paths.
Playing or hosting test tables is not available here.`

const TEXT_REFERENCE = `Bindings work in most fields: {{field}} or {{scope:field}}. Write \\{{ for literal braces.
Scopes: self (this block, the default), parent, parent.parent, face, opposite (the other face), card (name, amount and other fields of \
the current card), document, project (name, description, version), dictionary.
Example: "{{dictionary:cost}}: {{self:cost}}". Paths and colors take them too, also inside tags: source \
"art/frame-{{self:faction}}.png", @style(color={{self:accent}}){Burn}. With faction and accent as custom fields, a base card sets both once.
{{card:name}} shows the card name, so do not repeat it in a title override.
Bindings do not nest, but a value can itself be a binding: show {{self:title}} in the blueprint and give each card title \
"{{dictionary:fireball.name}}".

Rich text (text-block content; also export page regions and watermark). Newlines start paragraphs; @br() breaks a line. Escape literal \
\\ @ { } with a backslash.
@bold{} @italic{} @underline{} @strikethrough{}
@style(b,i,u,s,color=#C00,bg=#FFF,size=4mm,font=font:key,spacing=0.1mm,stroke=#000 0.2mm,shadow=#0008 0.2mm 0.2mm \
0.3mm,fill=path/texture.png){text}
@align(start|center|end|justify){paragraphs}
@list(){@item{one}@item{two}} and @list(ordered){...}
@icon(key=set/icon,size=1em) draws a project icon, here without the "icon:" prefix; for an icon of a resource package add \
pkg=author/package.
@img(src=path.png,w=5mm,h=5mm,fit=contain|cover|fill,align=start|center|end)
Tags can nest: @align(center){@bold{Attack} @icon(key=combat/sword)}

Resource references: fonts "font:key", icons "icon:set/icon" (as an image source), custom blocks by the \
project-relative path of their .ocblock file; prefix "author/package#" for resources of an installed package. \
get_project lists what the project has.`

function describeField(definition: EditorPropertyDefinition): string {
  const allowed = getPropertyAllowedValues(definition)
  const { min, max, defaultValue } = definition as { min?: number; max?: number; defaultValue?: unknown }
  return [
    allowed ? allowed.join('|') : definition.fieldType,
    min === undefined && max === undefined ? '' : `${min ?? ''}..${max ?? ''}`,
    defaultValue === undefined || defaultValue === '' ? '' : `default ${String(defaultValue)}`,
  ]
    .filter(Boolean)
    .join(', ')
}

function describeFields(type: string, omit: ReadonlySet<string> = new Set()): Record<string, string> {
  return Object.fromEntries(
    Object.entries(editableFields(getTypePropertyEditorSchema(type)))
      .filter(([key]) => !omit.has(key))
      .map(([key, definition]) => [key, describeField(definition)]),
  )
}

export function describeAllFields() {
  const common = describeFields('image-block')
  const shared = new Set(
    Object.keys(common).filter(key => BLOCK_TYPES.every(type => type === 'custom-block' || key in getTypePropertyEditorSchema(type))),
  )
  return {
    allBlocks: Object.fromEntries(Object.entries(common).filter(([key]) => shared.has(key))),
    ...Object.fromEntries(BLOCK_TYPES.map(type => [type, describeFields(type, type === 'custom-block' ? undefined : shared)])),
    'location in a face or simple-container-block': describeFields('simple-container-location'),
    'location in a flow-container-block': describeFields('flow-container-location', new Set(['index'])),
    'card-document': describeFields('card-document'),
    'card-face': describeFields('card-face'),
    notes: [
      'anchorPosition: l/c/r then t/c/b, e.g. "ct" is top center. Both the block point and the parent point it is measured from.',
      'Percent sizes are relative to the parent. A later sibling, then a higher zIndex, paints on top.',
      'rotation is in degrees; scale and rotation turn around transformAnchor.',
      'width and height are optional. Without them text, images, QR codes and flow containers take the size of their content (text ' +
      'wraps at the width of its parent); shapes, slots and simple containers fill the parent. ' +
      'In a flow-container-block, children without a size along its direction share the space ' +
      'the others leave, so an icon with a width and a text without one fit side by side.',
      'overflow of a text-block: visible lets text that does not fit stick out, hidden clips it, shrink reduces the whole text until ' +
      'it fits, down to 4pt. Use shrink instead of a fontSize per card. It needs a height, or a width for vertical text.',
      'slot-block marks an area where things can be placed when the card becomes a table object; it is not printed.',
      'view of a slot-block is what players other than the owner of the object see in it.',
      'custom-block also accepts the public fields of its source.',
    ],
  }
}

function describeExports() {
  return {
    example: createExportProfile('Example'),
    otherRules: { pdf: createExportRule('pdf'), objects: createExportRule('objects') },
    paperSizes: [...Object.keys(EXPORT_PAPER_SIZES), 'custom'],
    variables: {
      everywhere: EXPORT_VARIABLE_KEYS.map(key => `{{${key}}}`),
      imageAndObjectFileNames: EXPORT_FILE_VARIABLE_KEYS.map(key => `{{${key}}}`),
      pdfPageRegions: EXPORT_PAGE_VARIABLE_KEYS.map(key => `{{${key}}}`),
    },
    notes: [
      'selection: instances (cards only), blueprint, or blueprint-and-instances.',
      'images writes one file per card face; pdf lays cards out on sheets, repeating each card by its amount when ' +
      'useAmount is true; objects writes .ocobject folders for the table.',
      'faces: front, back or both. For double-sided PDF sheets set faces to both and paper.duplex to long-edge or short-edge.',
      'columns and rows of 0 fit as many as possible. Lengths are mm.',
      'paper.regions prints rich text in the margins, keyed lt ct rt lc rc lb cb rb: {"cb":{"content":"{{page}} / {{pages}}"}}.',
      'output.directory is project-relative or absolute. To export another language, set active with update_dictionary first.',
    ],
  }
}

export const referenceTool: McpTool = defineTool<{ topic: 'fields' | 'text' | 'export' }>({
  name: 'get_reference',
  title: 'Design reference',
  readOnly: true,
  description:
    'Look up how to write designs. fields: every block type and its fields. text: rich text, bindings and resource ' +
    'references. export: profile settings and variables.',
  properties: { topic: { type: 'string', enum: ['fields', 'text', 'export'] } },
  required: ['topic'],
  run: async ({ topic }) => ({ data: topic === 'fields' ? describeAllFields() : topic === 'text' ? TEXT_REFERENCE : describeExports() }),
})
