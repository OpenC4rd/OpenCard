import { plainDisplayName, resolveDictionaryText, type DisplayName } from '../workspace/model/projectDictionary'

export type { DisplayName }

/** 树节点的名称：显示翻译后的名字，字典缺键时标警告色，重命名从原始值开始。 */
export function cdeNodeName(raw: string, displayName: DisplayName = plainDisplayName) {
  const { text, missing } = displayName(raw)
  return { label: text, renameValue: raw, ...(missing.length > 0 ? { tone: 'warning' as const } : {}) }
}

/** 编辑器里的显示名：按项目当前语言的字典翻译，切换语言时调用方的 computed 会重新计算。 */
export function createCdeDisplayName(dictionary: () => Readonly<Record<string, string>> | null | undefined): DisplayName {
  return raw => resolveDictionaryText(raw, dictionary() ?? null)
}
