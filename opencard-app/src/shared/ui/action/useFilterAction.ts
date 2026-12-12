/** 标题栏里的筛选：平时是一个图标按钮，点开变成文本框，清空并离开后收回。 */
import { ref } from 'vue'
import type { OcActionBarItem } from './action.types'

const FILTER_ACTION_KEY = 'filter'
const FILTER_INPUT_WIDTH = 16

/** `open` 让它一开始就是展开的文本框。 */
export function useFilterAction(title: () => string, open = false) {
  /** null 表示收起。 */
  const draft = ref<string | null>(open ? '' : null)
  return {
    get query(): string { return draft.value ?? '' },
    get item(): OcActionBarItem {
      return draft.value === null
        ? { key: FILTER_ACTION_KEY, icon: 'mdiMagnify', title: title(), alwaysVisible: true }
        : { type: 'input', key: FILTER_ACTION_KEY, value: draft.value, title: title(), placeholder: title(),
          width: FILTER_INPUT_WIDTH, live: true, autofocus: true }
    },
    /** 点的是筛选按钮就打开并返回 true。 */
    select(key: string): boolean {
      if (key !== FILTER_ACTION_KEY) return false
      draft.value = ''
      return true
    },
    change(value: string): void { draft.value = value },
    blur(): void { if (!draft.value) draft.value = null },
    clear(): void { draft.value = null },
  }
}
