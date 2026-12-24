export type QqPending = { kind: 'feature' | 'bug-describe' | 'bug-version'; draft: string }

/** What to do with one message. `pending`: undefined leaves the sender's state alone, null clears it. */
export type QqAction = {
  reply?: string
  submit?: { labels: string[]; content: string; version?: string | null }
  pending?: QqPending | null
}

export const QQ_PENDING_TTL_SECONDS = 300

// The same tips the app shows in its title bar.
export const QQ_TIPS = [
  'OpenCard 的四环图标是 O-P-C-D。',
  '欢迎页的背景墙会随机嵌入你的项目封面。',
  '你可以自制语言包。',
  '想再看一遍教程，只需要去设置里把对应的“看过的教程”叉掉。',
]

function helpText(source: 'group' | 'c2c'): string {
  return [
    '可用指令：',
    ...(source === 'c2c' ? ['/feature：提交功能请求', '/bug：反馈 bug'] : []),
    '/download：获取下载链接',
    '/tip：随机一条使用小贴士',
    '/help：查看本说明',
    source === 'c2c' ? '不带指令直接发文字，也会作为建议提交。' : '功能请求和 bug 反馈请私聊我提交。',
  ].join('\n')
}

const GROUP_NOT_ALLOWED = '功能请求和 bug 反馈请私聊我提交，群里不支持。'
const DOWNLOAD = '下载 OpenCard：https://github.com/OpenC4rd/OpenCard/releases/latest'
const ASK_FEATURE = '好的，直接回复你的想法吧（5 分钟内有效）。'
const ASK_BUG = '请描述遇到的问题（5 分钟内有效）。'
const ASK_VERSION = '用的是哪个版本？在应用的「关于 OpenCard」里可以看到，例如 0.5.1。不确定就回复「不知道」。'
const REASK_VERSION = '没看出版本号，请回复形如 0.5.1 的版本号；不确定就回复「不知道」。'

const VERSION_PATTERN = /v?(\d+\.\d+(?:\.\d+)?(?:[-+][\w.]+)?)/i
const UNKNOWN_VERSION_PATTERN = /^(不知道|不清楚|不记得|跳过)$/

function askBugVersion(description: string): QqAction {
  return { reply: ASK_VERSION, pending: { kind: 'bug-version', draft: description } }
}

function submitFeature(content: string): QqAction {
  return { submit: { labels: ['qq', 'feature'], content }, pending: null }
}

/** Pure decision for one cleaned message and the sender's unexpired pending state. */
export function decideQqAction(
  content: string,
  pending: QqPending | null,
  { source = 'c2c', random = Math.random }: { source?: 'group' | 'c2c'; random?: () => number } = {},
): QqAction {
  if (content.startsWith('/')) {
    const match = /^\/(\S+)\s*([\s\S]*)$/.exec(content)
    const name = match?.[1]?.toLowerCase()
    const text = match?.[2]?.trim() ?? ''
    if (name === 'help') return { reply: helpText(source) }
    if (name === 'download') return { reply: DOWNLOAD }
    if (name === 'tip') return { reply: QQ_TIPS[Math.floor(random() * QQ_TIPS.length)]! }
    if ((name === 'feature' || name === 'bug') && source === 'group') return { reply: GROUP_NOT_ALLOWED }
    if (name === 'feature') {
      return text ? submitFeature(text) : { reply: ASK_FEATURE, pending: { kind: 'feature', draft: '' } }
    }
    if (name === 'bug') {
      return text ? askBugVersion(text) : { reply: ASK_BUG, pending: { kind: 'bug-describe', draft: '' } }
    }
    return { reply: `不认识这个指令。\n${helpText(source)}` }
  }

  if (source === 'group') return { reply: GROUP_NOT_ALLOWED }
  if (pending?.kind === 'feature') return submitFeature(content)
  if (pending?.kind === 'bug-describe') return askBugVersion(content)
  if (pending?.kind === 'bug-version') {
    const version = VERSION_PATTERN.exec(content)?.[1]
    if (version) return { submit: { labels: ['qq', 'bug'], content: pending.draft, version }, pending: null }
    if (UNKNOWN_VERSION_PATTERN.test(content.trim())) {
      return { submit: { labels: ['qq', 'bug', 'no-version'], content: pending.draft, version: null }, pending: null }
    }
    return { reply: REASK_VERSION }
  }
  return { submit: { labels: ['qq'], content } }
}
