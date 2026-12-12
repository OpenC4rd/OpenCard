import { isRecord } from '../../../shared/model/record'
export { PROJECT_DICTIONARY_FILE_NAME } from './projectStructure'

export type ProjectDictionary = {
  active?: string
  base?: Record<string, string>
  languages?: Record<string, Record<string, string>>
}

type ResolvedProjectDictionary = Record<string, string>

type DictionaryResolution = {
  values: ResolvedProjectDictionary
  warning: 'active-language-missing' | null
}

export const dictionaryRecordKeyPattern = /^(?![0-9])[A-Za-z0-9_.-]+$/
export const dictionaryLanguageKeyPattern = /^[A-Za-z]{2,8}(?:[-_][A-Za-z0-9]{2,8})*$/

function hasCaseInsensitiveDuplicates(keys: readonly string[]): boolean {
  const identities = keys.map(key => key.toLocaleLowerCase())
  return new Set(identities).size !== identities.length
}

function parseStringRecord(value: unknown, keyPattern: RegExp): Record<string, string> | null {
  if (!isRecord(value)) return null
  const entries = Object.entries(value)
  if (hasCaseInsensitiveDuplicates(entries.map(([key]) => key))) return null
  if (entries.some(([key, child]) => !keyPattern.test(key) || typeof child !== 'string')) return null
  return Object.fromEntries(entries) as Record<string, string>
}

export function parseProjectDictionary(value: unknown): ProjectDictionary | null {
  if (!isRecord(value)) return null
  const allowedKeys = new Set(['active', 'base', 'languages'])
  if (Object.keys(value).some(key => !allowedKeys.has(key))) return null
  if (value.active !== undefined && typeof value.active !== 'string') return null
  if (typeof value.active === 'string' && value.active !== ''
    && !dictionaryLanguageKeyPattern.test(value.active)) return null
  if (value.base !== undefined && !isRecord(value.base)) return null
  if (value.languages !== undefined && !isRecord(value.languages)) return null

  const base = value.base === undefined ? {} : parseStringRecord(value.base, dictionaryRecordKeyPattern)
  if (!base) return null

  const languageEntries = Object.entries(value.languages ?? {})
  const languageKeys = languageEntries.map(([key]) => key)
  if (hasCaseInsensitiveDuplicates(languageKeys)) return null
  if (languageKeys.some(key => !dictionaryLanguageKeyPattern.test(key))) return null

  const baseIdentities = new Map(Object.keys(base).map(key => [key.toLocaleLowerCase(), key]))
  const languages: Record<string, Record<string, string>> = {}
  for (const [languageKey, rawOverrides] of languageEntries) {
    const overrides = parseStringRecord(rawOverrides, dictionaryRecordKeyPattern)
    if (!overrides) return null
    if (Object.keys(overrides).some(key => !baseIdentities.has(key.toLocaleLowerCase()))) return null
    languages[languageKey] = Object.fromEntries(Object.entries(overrides).map(([key, child]) => (
      [baseIdentities.get(key.toLocaleLowerCase())!, child]
    )))
  }

  const dictionary: ProjectDictionary = {}
  if (value.active) dictionary.active = value.active
  if (Object.keys(base).length > 0) dictionary.base = base
  if (languageEntries.length > 0) dictionary.languages = languages
  return dictionary
}

export function parseProjectDictionaryText(content: string): ProjectDictionary | null {
  try {
    return parseProjectDictionary(JSON.parse(content))
  } catch {
    return null
  }
}

export function serializeProjectDictionary(dictionary: ProjectDictionary): string {
  const normalized = parseProjectDictionary(dictionary)
  if (!normalized) throw new Error('Invalid project dictionary')
  return JSON.stringify(normalized, null, 2)
}

const primaryLanguage = (key: string) => key.split(/[-_]/)[0]!.toLocaleLowerCase()

/** 先找完全一致的语言（不分大小写），再按主语言找：界面是 en-US 时能用上字典里的 en。 */
function findDictionaryLanguage(languages: [string, Record<string, string>][], language: string) {
  return languages.find(([key]) => key.toLocaleLowerCase() === language.toLocaleLowerCase())
    ?? languages.find(([key]) => primaryLanguage(key) === primaryLanguage(language))
}

/**
 * 字典手动指定了语言（`active`）就用它；没指定时按界面语言自动选，对不上就只用 `base`。
 * 自动选择只在运行时生效，不写回文件：字典是项目文件，协作者的界面语言可能各不相同。
 */
export function resolveProjectDictionary(dictionary: ProjectDictionary, interfaceLanguage?: string): DictionaryResolution {
  const base = dictionary.base ?? {}
  const languages = Object.entries(dictionary.languages ?? {})
  if (!dictionary.active) {
    const preferred = interfaceLanguage ? findDictionaryLanguage(languages, interfaceLanguage) : undefined
    return { values: { ...base, ...preferred?.[1] }, warning: null }
  }

  const languageEntry = languages.find(
    ([key]) => key.toLocaleLowerCase() === dictionary.active!.toLocaleLowerCase(),
  )
  if (!languageEntry) {
    return { values: { ...base }, warning: 'active-language-missing' }
  }
  return { values: { ...base, ...languageEntry[1] }, warning: null }
}

const dictionaryTokenPattern = /(\\?)\{\{\s*dictionary\s*:\s*([^{}]+?)\s*\}\}/gi

export type DictionaryText = {
  text: string
  /** 字典里找不到或循环引用的键；显示时退回键名本身。 */
  missing: string[]
}

/** 展开名称里的 `{{dictionary:键名}}`，字典值里可以继续引用其它键；其它作用域的引用原样保留。 */
export function resolveDictionaryText(
  raw: string,
  dictionary: Readonly<Record<string, string>> | null,
  stack: ReadonlySet<string> = new Set(),
): DictionaryText {
  const missing: string[] = []
  const text = raw.replace(dictionaryTokenPattern, (token: string, escape: string, key: string) => {
    if (escape) return token.slice(1)
    const value = dictionary && Object.prototype.hasOwnProperty.call(dictionary, key) ? dictionary[key] : undefined
    if (value === undefined || stack.has(key)) {
      missing.push(key)
      return key
    }
    const nested = resolveDictionaryText(value, dictionary, new Set([...stack, key]))
    missing.push(...nested.missing)
    return nested.text
  })
  return { text, missing }
}

/** 把原始名称变成显示名；编辑器各处通过参数拿到它，默认原样显示。 */
export type DisplayName = (raw: string) => DictionaryText
export const plainDisplayName: DisplayName = raw => ({ text: raw, missing: [] })
