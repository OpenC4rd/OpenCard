/** 集市的地址：一个 GitHub 仓库，统一写成 `owner/repo`。文件与链接的约定见 docs/素材包集市.md。 */

export const OFFICIAL_MARKET_REPOSITORY = 'OpenC4rd/packages'

const REPOSITORY_PATTERN = /^(?:https?:\/\/)?(?:www\.)?(?:github\.com\/)?([a-z\d][a-z\d-]{0,38})\/([\w.-]{1,100}?)(?:\.git)?\/?$/i

/** 接受 `owner/repo` 或仓库网址；认不出来返回 null。 */
export function normalizeMarketRepository(value: unknown): string | null {
  const match = typeof value === 'string' ? REPOSITORY_PATTERN.exec(value.trim()) : null
  return match && !/^\.+$/.test(match[2]!) ? `${match[1]}/${match[2]}` : null
}

export function isSameRepository(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase()
}

/** 用户添加的集市：去掉认不出的、重复的和官方那个（官方总是在，不用写进设置）。 */
export function normalizeMarketRepositories(value: unknown): string[] {
  const result: string[] = []
  for (const candidate of Array.isArray(value) ? value : []) {
    const repository = normalizeMarketRepository(candidate)
    if (repository && ![OFFICIAL_MARKET_REPOSITORY, ...result].some(known => isSameRepository(known, repository))) result.push(repository)
  }
  return result
}
