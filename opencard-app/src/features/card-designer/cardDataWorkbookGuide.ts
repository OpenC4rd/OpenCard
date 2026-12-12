/** Lives in a hidden column: users never see it, agents reading the sheet do. Import ignores this cell. */
export function createAgentGuide(blueprintLetter: string): string {
  return [
    'This is an OpenCard card data table that can be imported back into OpenCard.',
    'Row 1 and columns A and B hold hidden identity data. Do not edit, move, add or remove them.',
    `Column ${blueprintLetter} is the blueprint (__blueprint__).`,
    'Every column to its right is one card instance: row 1 holds the instance id and row 2 holds the instance name.',
    'To change an existing instance, keep its id in row 1 and edit only the cells in that column.',
    'To add a new instance, use an empty column to the right of the last instance column and leave its row 1 id empty.',
    'A new instance needs a name in row 2. Then fill in its fields.',
    `An instance cell that is empty, or contains =$${blueprintLetter}<row>, is not overridden: it inherits its value.`,
    'An instance can also inherit from other instances. Those cells hold plain values, and leaving them unchanged keeps them inherited.',
    'No other formulas are supported. Array and object values are written as JSON strings.',
    'A Block name appears only in the first row of its merged cell, and changing it renames the Block.',
    'Do not add or remove data rows. Importing never deletes instances; deleting happens in OpenCard.',
  ].join('\n')
}
