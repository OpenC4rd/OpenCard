/** 数据表里各处的操作定义；点了之后做什么由数据表决定。 */
import type { OcActionDefinition, OcActionMenuEntry } from '../../shared/ui/action/action.types'
import type { CdeDataTableColumn, CdeDataTableFieldRow } from './useCdeDataTableModel'

export function createDataTableActions(t: (key: string) => string) {
  const removeBlockAction = (): OcActionDefinition => ({
    key: 'remove-block', icon: 'mdiClose', title: t('cardDesigner.dataTable.stopEditingBlock'),
  })
  const resetFieldAction = (): OcActionDefinition => ({
    key: 'reset-field', icon: 'mdiUndoVariant', title: t('cardDesigner.dataTable.resetBlueprintValue'),
  })
  const editFieldDefinitionAction = (): OcActionDefinition => ({
    key: 'edit-field-definition', icon: 'mdiPencilOutline', title: t('cardDesigner.dataTable.editFieldDefinition'),
  })
  const excludeFieldAction = (): OcActionDefinition => ({
    key: 'exclude-field', icon: 'mdiClose', title: t('cardDesigner.dataTable.stopEditingField'),
  })
  const resetCellAction = (): OcActionDefinition => ({
    key: 'reset-cell', icon: 'mdiUndoVariant', title: t('cardDesigner.dataTable.resetOverride'),
  })

  function columnCommands(column: CdeDataTableColumn): OcActionMenuEntry[] {
    if (column.kind === 'blueprint') return [{
      key: 'duplicate',
      icon: 'mdiPlus',
      title: t('cardDesigner.dataTable.duplicateBlueprint'),
    }]
    return [
      { key: 'rename', icon: 'mdiPencilOutline', title: t('cardDesigner.dataTable.renameInstance') },
      { key: 'duplicate', icon: 'mdiNumeric2BoxMultipleOutline', title: t('cardDesigner.dataTable.duplicateInstance') },
      { type: 'divider', key: 'column-danger-divider' },
      { key: 'delete', icon: 'mdiTrashCanOutline', iconTone: 'danger', title: t('cardDesigner.dataTable.deleteInstance') },
    ]
  }

  function fieldCommands(field: CdeDataTableFieldRow): OcActionMenuEntry[] {
    return [
      ...(field.definitionEditable ? [
        editFieldDefinitionAction(),
        { type: 'divider' as const, key: 'field-definition-divider' },
      ] : []),
      excludeFieldAction(),
    ]
  }

  return {
    columnCommands, fieldCommands, removeBlockAction, resetFieldAction,
    editFieldDefinitionAction, excludeFieldAction, resetCellAction,
  }
}
