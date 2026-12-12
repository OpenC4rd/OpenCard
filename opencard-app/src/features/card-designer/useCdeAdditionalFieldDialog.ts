/** 自定义属性的新建、编辑和删除对话框：只在母版上、针对选中的块。 */
import { computed, ref, type Ref } from 'vue'
import {
  validateAdditionalFieldKey,
  type AdditionalFieldDefinition,
  type AdditionalFieldKeyError,
  type CardBlock,
  type CardDocument,
} from '../../entities/card/model'
import { additionalFieldTypes } from '../../entities/card/schema'
import { findCdeBlock, type useCdeBlockFieldCommands } from './useCdeBlockFieldCommands'

type CdeAdditionalFieldCreateMutation = {
  key: string
  fieldKey: string
  definition: AdditionalFieldDefinition
}

export type CdeAdditionalFieldType = (typeof additionalFieldTypes)[number]

type CdeAdditionalFieldCreateDraft = {
  fieldKey: string
  fieldType: CdeAdditionalFieldType
  title: string
}

type UseCdeAdditionalFieldDialogOptions = {
  cardDoc: Readonly<Ref<CardDocument | null>>
  selectedBlock: Readonly<Ref<CardBlock | null>>
  selectedCardId: Readonly<Ref<string | null>>
  blueprintCardId: string
  blockFieldCommands: ReturnType<typeof useCdeBlockFieldCommands>
}

export function useCdeAdditionalFieldDialog(options: UseCdeAdditionalFieldDialogOptions) {
  const additionalFieldCreateDialogOpen = ref(false)
  const additionalFieldTargetBlockId = ref<string | null>(null)
  const additionalFieldDialogMode = ref<'create' | 'edit'>('create')
  const additionalFieldEditDefinition = ref<AdditionalFieldDefinition | null>(null)
  const additionalFieldCreateDraft = ref<CdeAdditionalFieldCreateDraft>({
    fieldKey: '',
    fieldType: additionalFieldTypes[0] ?? 'string',
    title: '',
  })
  const canCreateAdditionalField = computed(() => Boolean(
    options.selectedBlock.value
    && options.selectedCardId.value === options.blueprintCardId,
  ))
  const additionalFieldCreateError = computed<AdditionalFieldKeyError | 'invalid-target' | null>(() => {
    const document = options.cardDoc.value
    const block = document && additionalFieldTargetBlockId.value
      ? findCdeBlock(document, additionalFieldTargetBlockId.value)
      : null
    if (!block) return 'invalid-target'
    if (!additionalFieldTypes.includes(additionalFieldCreateDraft.value.fieldType)) {
      return 'unsupported-field-type'
    }
    if (additionalFieldDialogMode.value === 'edit') return null
    return validateAdditionalFieldKey(block, additionalFieldCreateDraft.value.fieldKey)
  })

  function createAdditionalField({ key, fieldKey, definition }: CdeAdditionalFieldCreateMutation) {
    return options.blockFieldCommands.createField({
      cardId: options.blueprintCardId,
      blockId: key,
      fieldKey,
      definition,
    })
  }

  function openAdditionalFieldCreateDialog(
    blockId: string | null = options.selectedBlock.value?.id ?? null,
    cardId: string | null = options.selectedCardId.value,
  ): boolean {
    if (!blockId || cardId !== options.blueprintCardId || !options.cardDoc.value
      || !findCdeBlock(options.cardDoc.value, blockId)) return false
    additionalFieldTargetBlockId.value = blockId
    additionalFieldDialogMode.value = 'create'
    additionalFieldEditDefinition.value = null
    additionalFieldCreateDraft.value = {
      fieldKey: '',
      fieldType: additionalFieldTypes[0] ?? 'string',
      title: '',
    }
    additionalFieldCreateDialogOpen.value = true
    return true
  }

  function openAdditionalFieldEditDialog(blockId: string, fieldKey: string): boolean {
    if (options.selectedCardId.value !== options.blueprintCardId || !options.cardDoc.value) return false
    const block = findCdeBlock(options.cardDoc.value, blockId)
    const definition = block?.additionalFieldDefinition?.[fieldKey]
    if (!block || !definition) return false
    additionalFieldTargetBlockId.value = blockId
    additionalFieldDialogMode.value = 'edit'
    additionalFieldEditDefinition.value = definition
    additionalFieldCreateDraft.value = {
      fieldKey,
      fieldType: definition.fieldType,
      title: definition.title ?? '',
    }
    additionalFieldCreateDialogOpen.value = true
    return true
  }

  function closeAdditionalFieldCreateDialog(): void {
    additionalFieldCreateDialogOpen.value = false
    additionalFieldTargetBlockId.value = null
    additionalFieldDialogMode.value = 'create'
    additionalFieldEditDefinition.value = null
  }

  function submitAdditionalFieldCreate(definition: AdditionalFieldDefinition): AdditionalFieldKeyError | 'invalid-target' | null {
    const document = options.cardDoc.value
    const block = document && additionalFieldTargetBlockId.value
      ? findCdeBlock(document, additionalFieldTargetBlockId.value)
      : null
    const error = additionalFieldCreateError.value
    if (!block || error) return error ?? 'invalid-target'
    const result = createAdditionalField({
      key: block.id,
      fieldKey: additionalFieldCreateDraft.value.fieldKey,
      definition,
    })
    if (!result) closeAdditionalFieldCreateDialog()
    return result
  }

  function submitAdditionalFieldEdit(definition: AdditionalFieldDefinition): boolean {
    if (!additionalFieldTargetBlockId.value) return false
    const updated = options.blockFieldCommands.updateFieldDefinition({
      cardId: options.blueprintCardId,
      blockId: additionalFieldTargetBlockId.value,
      fieldKey: additionalFieldCreateDraft.value.fieldKey,
    }, definition)
    if (updated) closeAdditionalFieldCreateDialog()
    return updated
  }

  function removeAdditionalFieldDefinition(): boolean {
    if (!additionalFieldTargetBlockId.value) return false
    const removed = options.blockFieldCommands.removeFieldDefinition({
      cardId: options.blueprintCardId,
      blockId: additionalFieldTargetBlockId.value,
      fieldKey: additionalFieldCreateDraft.value.fieldKey,
    })
    if (removed) closeAdditionalFieldCreateDialog()
    return removed
  }

  return {
    canCreateAdditionalField,
    additionalFieldCreateDialogOpen,
    additionalFieldCreateDraft,
    additionalFieldCreateError,
    additionalFieldDialogMode,
    additionalFieldEditDefinition,
    additionalFieldTypeOptions: additionalFieldTypes,
    createAdditionalField,
    openAdditionalFieldCreateDialog,
    openAdditionalFieldEditDialog,
    closeAdditionalFieldCreateDialog,
    submitAdditionalFieldCreate,
    submitAdditionalFieldEdit,
    removeAdditionalFieldDefinition,
  }
}
