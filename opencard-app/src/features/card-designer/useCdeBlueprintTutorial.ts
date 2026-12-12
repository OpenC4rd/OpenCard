import { onBeforeUnmount, watch, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAppSettingsStore } from '../settings/store/appSettingsStore'
import { useTutorialStore } from '../tutorials/tutorialStore'
import type { useCdeBlockFieldCommands } from './useCdeBlockFieldCommands'

const ID = 'blueprint'
/** 内置「新手教程」模板里那份示例文档；引导只在它上面跑，不动用户自己的作品。 */
export const isBlueprintTutorialDocument = (document: { id: string } | null) => document?.id === 'card-document-tutorial'
type FieldCommands = ReturnType<typeof useCdeBlockFieldCommands>

/** 「蓝图与实例」教程：第一次打开示例牌组时启动，每一步等用户真的点了、改了才推进。 */
export function useCdeBlueprintTutorial(options: {
  ready: Readonly<Ref<boolean>>
  selectedCardId: Readonly<Ref<string | null>>
  cardDoc: Readonly<Ref<{ instances?: readonly { id: string, name: string }[] } | null>>
  /** 牌名可能引用字典，按翻译后的名字认。 */
  displayName: (raw: string) => { text: string }
  selectedBlockIdsByFace: Readonly<Ref<Record<string, readonly string[]>>>
  blueprintCardId: string
}) {
  const tutorial = useTutorialStore()
  // 教程点名的两张牌按显示名认，名字取自当前界面语言的文案，和步骤里写的一致；
  // 项目字典会按界面语言自动选语言，所以显示名和文案对得上。按 ID 认不出旧模板建的项目。
  const { t } = useI18n()
  const settings = useAppSettingsStore()
  const isBlueprint = (cardId: string | null) => cardId === options.blueprintCardId
  const complete = (...steps: string[]) => steps.forEach(step => tutorial.completeStep(ID, step))

  watch(() => options.ready.value && settings.isReady.value && !tutorial.session.value
    && !settings.settings.value.tutorials.seen.includes(ID), ready => {
    if (ready) tutorial.start(ID)
  }, { immediate: true })
  // 步骤切换时也检查一次：要点的牌或块已经选中时（比如上次退出前选着），直接推进而不是卡住。
  const step = () => tutorial.session.value?.step.id
  watch([options.selectedCardId, step], ([cardId]) => {
    const raw = options.cardDoc.value?.instances?.find(card => card.id === cardId)?.name
    const name = raw === undefined ? undefined : options.displayName(raw).text.trim()
    if (isBlueprint(cardId)) complete('open-master')
    else if (name === t('tutorial.blueprint.focusCard')) complete('open-card', 'back-to-card', 'return')
    else if (name === t('tutorial.blueprint.compareCard')) complete('compare')
  })
  watch([options.selectedBlockIdsByFace, step], ([faces]) => {
    if (Object.values(faces).some(ids => ids.includes('corner-top'))) complete('pick-corner')
  }, { deep: true })
  onBeforeUnmount(() => { if (tutorial.session.value?.tutorialId === ID) tutorial.exit() })

  /** 包一层字段命令，成功的修改与重置就是教程的完成信号。 */
  function track(commands: FieldCommands): FieldCommands {
    return {
      ...commands,
      updateField(target, value, mode) {
        const updated = commands.updateField(target, value, mode)
        // 输入时每敲一个字都会写一次，只有改到这一步要求的值才算完成。
        if (updated && target.blockId === 'corner-top') {
          const enlarged = target.fieldKey === 'fontSize' && parseFloat(String(value)) === 14
          const blackened = target.fieldKey === 'color' && String(value).toLowerCase() === '#000000'
          if (isBlueprint(target.cardId) ? enlarged : blackened) complete(isBlueprint(target.cardId) ? 'resize' : 'override')
        }
        return updated
      },
      resetField(target) {
        const reset = commands.resetField(target)
        if (reset && !isBlueprint(target.cardId) && target.blockId === 'corner-top' && target.fieldKey === 'color') complete('reset')
        return reset
      },
    }
  }

  return { track }
}
