/**
 * 编辑器顶部搜索框的状态：正在打的字，和选中的几项。
 * 只在它们变化时求值，结果留到下一次：正在改的行不会改着改着消失，新增和改名的也总看得见。
 */
import { computed, ref, shallowRef, watch, type Ref } from 'vue'
import type { OcActionDefinition } from '../action/action.types'
import type { IconToken } from '../icon/iconRegistry'
import { createFilterMatcher } from '../node/nodeFilter'

/** 可以选的一项；`detail` 说明它是什么，如「卡牌」。 */
export type SearchOption = { key: string; label: string; detail: string; icon: IconToken }
export type SearchInput = {
  /** 没打字时是 null。 */
  matches: ((text: string) => boolean) | null
  picked: ReadonlySet<string>
}
export type SearchTranslate = (key: string, parameters?: Record<string, unknown>) => string

/** 收起时不筛选，但留着打过的字和选中的项，下次打开接着用。 */
export function useSearchBar<T>(
  translate: SearchTranslate,
  options: Readonly<Ref<readonly SearchOption[]>>,
  evaluate: (input: SearchInput) => T,
) {
  const open = ref(false)
  const text = ref('')
  const picked = ref<string[]>([])
  /** 选过但已经删掉的不算。 */
  const existing = computed(() => picked.value.filter(key => options.value.some(option => option.key === key)))
  const run = (): T => evaluate(open.value
    ? { matches: createFilterMatcher(text.value), picked: new Set(existing.value) }
    : { matches: null, picked: new Set() })
  const result = shallowRef(run())
  watch([open, text, () => existing.value.join('\n')], () => { result.value = run() }, { flush: 'sync' })
  return {
    open, text, picked, options, result,
    toggle: () => { open.value = !open.value },
    /** 放在编辑器标题栏里的开关。 */
    action: computed<OcActionDefinition>(() => ({
      key: 'search', icon: 'mdiMagnify', title: translate('app.search.title'), active: open.value,
    })),
  }
}
