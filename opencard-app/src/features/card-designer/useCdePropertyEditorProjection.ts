/**
 * Projects only the currently selected Card Designer records for PropertyEditor.
 * Data-table cells and their cache intentionally belong to a separate lifecycle.
 */
import { computed, type Ref } from 'vue'
import {
  getCardFieldKeys,
  type CardBlock,
  type CardDocument,
  type CardFaceKey,
} from '../../entities/card/model'
import { findInheritedSource, resolveInstanceLayers } from '../../entities/card/instance'
import { getPropertyValueKind } from '../../entities/card/schema'
import type { ParentLookup } from '../../entities/card/tree'
import type { PropertyEditorInput } from '../../shared/ui/property-editor/propertyEditor.types'
import type {
  ReferenceCompletionContext,
  ReferenceCompletionScope,
} from '../editor-runtime/services/referenceCompletion'
import type { CardPropertyEditorInput } from '../card-properties/cardPropertyFieldDefinitions'
import type { DisplayName } from '../workspace/model/projectDictionary'
import type { OcActionDefinition } from '../../shared/ui/action/action.types'
import { OPEN_INHERITED_CARD_ACTION_PREFIX } from './cdeInstanceInheritance'
import {
  createCdeCardReferenceScope,
  createCdeDictionaryReferenceScope,
  createCdeProjectReferenceScope,
  enrichCardPropertyFieldDefinition,
  type CdePropertyProjectContext,
} from './cdePropertyFieldEnrichment'

type UseCdePropertyEditorProjectionOptions = {
  cardDoc: Readonly<Ref<CardDocument | null>>
  documentRevision: Readonly<Ref<number>>
  activeFaceKey: Readonly<Ref<CardFaceKey>>
  selectedCardId: Readonly<Ref<string | null>>
  selectedBlock: Readonly<Ref<CardBlock | null>>
  parentLookup: Readonly<Ref<ParentLookup>>
  rawPropertyInputs: Readonly<Ref<readonly CardPropertyEditorInput[]>>
  projectContext: Readonly<Ref<CdePropertyProjectContext>>
  blueprintCardId: string
  displayName: DisplayName
  translate: (messageKey: string, parameters?: Record<string, unknown>) => string
  hasMessage: (messageKey: string) => boolean
}

export function useCdePropertyEditorProjection(options: UseCdePropertyEditorProjectionOptions) {
  const propertyEditorInputs = computed<readonly PropertyEditorInput[]>(() => {
    options.documentRevision.value
    const document = options.cardDoc.value
    if (!document) return []

    const projectContext = options.projectContext.value
    const selectedCard = !options.selectedCardId.value
      || options.selectedCardId.value === options.blueprintCardId
      ? null
      : document.instances?.find(instance => instance.id === options.selectedCardId.value) ?? null
    const currentCard = selectedCard ?? document
    const currentFace = document.faces[options.activeFaceKey.value]
    const oppositeFace = document.faces[options.activeFaceKey.value === 'front' ? 'back' : 'front']
    const selectedBlock = options.selectedBlock.value
    const currentCardScope = cardScope(
      options.selectedCardId.value === options.blueprintCardId
        ? options.translate('propertyEditor.references.currentCardBlueprint')
        : options.translate('propertyEditor.references.currentCard'),
      currentCard as unknown as Readonly<Record<string, unknown>>,
      options,
    )
    const documentScope = cardScope(
      options.translate('propertyEditor.references.document'),
      document as unknown as Readonly<Record<string, unknown>>,
      options,
    )
    const currentFaceScope = cardScope(
      options.translate('propertyEditor.references.currentFace'),
      currentFace as unknown as Readonly<Record<string, unknown>>,
      options,
    )
    const oppositeFaceScope = cardScope(
      options.translate('propertyEditor.references.oppositeFace'),
      oppositeFace as unknown as Readonly<Record<string, unknown>>,
      options,
    )
    const currentBlockScope = selectedBlock
      ? cardScope(
          options.translate('propertyEditor.references.self'),
          selectedBlock as unknown as Readonly<Record<string, unknown>>,
          options,
        )
      : undefined
    const projectScope = projectContext.information
      ? createCdeProjectReferenceScope({
          label: options.translate('propertyEditor.references.project'),
          project: projectContext.information,
          translate: options.translate,
          hasMessage: options.hasMessage,
        })
      : undefined
    const dictionaryScope = projectContext.dictionary
      ? createCdeDictionaryReferenceScope(
          options.translate('propertyEditor.references.dictionary'),
          projectContext.dictionary,
        )
      : undefined
    const ancestorScopes = selectedBlock
      ? createAncestorScopes(selectedBlock.id, options)
      : []

    const editableDefinitionKeys = selectedBlock && options.selectedCardId.value === options.blueprintCardId
      ? new Set(Object.keys(selectedBlock.additionalFieldDefinition ?? {}))
      : new Set<string>()
    const editDefinitionAction: OcActionDefinition = {
      key: 'edit-field-definition',
      icon: 'mdiPencilOutline',
      title: options.translate('propertyEditor.customFields.edit'),
    }

    const layers = selectedCard ? resolveInstanceLayers(document, selectedCard) : []
    const inheritedActions = (blockId: string, fieldKey: string): OcActionDefinition[] | undefined => {
      const isOwn = Object.prototype.hasOwnProperty.call(selectedCard?.data[blockId] ?? {}, fieldKey)
      const source = isOwn ? undefined : findInheritedSource(layers, blockId, fieldKey)
      return source ? [{
        key: `${OPEN_INHERITED_CARD_ACTION_PREFIX}${source.id}`,
        icon: 'mdiArrowUp',
        title: options.translate('cardDesigner.inheritance.from', { name: options.displayName(source.name || source.id).text }),
      }] : undefined
    }

    return options.rawPropertyInputs.value.map(input => ({
      ...input,
      fields: Object.fromEntries(Object.entries(input.fields).map(([fieldKey, definition]) => {
        const hasFaceContext = Boolean(selectedBlock) || input.key === currentFace.id
        const referenceContext: ReferenceCompletionContext | undefined = getCardFieldKeys(input.record)
          .includes(fieldKey) ? {
          currentBlock: currentBlockScope,
          currentCard: currentCardScope,
          currentFace: hasFaceContext ? currentFaceScope : undefined,
          oppositeFace: hasFaceContext ? oppositeFaceScope : undefined,
          document: documentScope,
          project: projectScope,
          dictionary: dictionaryScope,
          allowedScopes: definition.bindingScopes,
          getAncestor: depth => ancestorScopes[depth - 1],
          targetKind: getPropertyValueKind(definition),
        } : undefined
        return [fieldKey, {
          ...enrichCardPropertyFieldDefinition({
            definition,
            record: input.record,
            referenceContext,
            resourceEnvironment: projectContext.resourceEnvironment,
          }),
          ...(input.key === selectedBlock?.id
            ? { actions: editableDefinitionKeys.has(fieldKey) ? [editDefinitionAction] : inheritedActions(input.key, fieldKey) }
            : {}),
        }]
      })),
    }))
  })

  return { propertyEditorInputs }
}

function createAncestorScopes(
  blockId: string,
  options: UseCdePropertyEditorProjectionOptions,
): ReferenceCompletionScope[] {
  const scopes: ReferenceCompletionScope[] = []
  let currentBlockId = blockId
  let depth = 1
  while (true) {
    const parent = options.parentLookup.value.get(currentBlockId)
    if (!parent || parent.type === 'card-face') break
    scopes.push(cardScope(
      depth === 1
        ? options.translate('propertyEditor.references.parent')
        : options.translate('propertyEditor.references.ancestor', { depth }),
      parent as unknown as Readonly<Record<string, unknown>>,
      options,
    ))
    currentBlockId = parent.id
    depth += 1
  }
  return scopes
}

function cardScope(
  label: string,
  record: Readonly<Record<string, unknown>>,
  options: Pick<UseCdePropertyEditorProjectionOptions, 'translate' | 'hasMessage' | 'projectContext'>,
): ReferenceCompletionScope {
  return createCdeCardReferenceScope({
    label,
    record,
    dictionary: options.projectContext.value.dictionary,
    translate: options.translate,
    hasMessage: options.hasMessage,
  })
}
