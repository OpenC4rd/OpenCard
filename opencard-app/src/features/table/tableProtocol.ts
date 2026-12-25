/** 牌桌协议（octable v1）里客户端用到的消息和邀请地址，见 docs/牌桌协议.md。 */
import type { OcstateEntity } from '../../entities/ocstate/ocstate'
import type { OcstateAct } from '../../entities/ocstate/ocstateOps'

export const TABLE_PROTOCOL_VERSION = 1

export interface TableAsset {
  hash: string
}

export interface TableProgress {
  done: number
  total: number
}

export interface TablePlayer {
  id: string
  name: string
  host?: boolean
  online?: boolean
  /** 主机量到的往返时间，毫秒。 */
  ping?: number
  assets?: TableProgress
}

/** 谁手里拿着哪些东西，离开原处多远（桌面坐标，毫米）。 */
export interface TableHeld {
  by: string
  ids: string[]
  x?: number
  y?: number
}

/** 只有房主能要求主机做的事。 */
export type TableControl = 'restart' | 'undo' | 'redo' | 'record-start' | 'record-stop'

/**
 * 执行过的一批操作。自己看不见的事，`ops` 是空的，也不说是谁做的；有一部分看不见时没有 `ops`，
 * 改成 `entities`：哪些实物变成了什么样，`null` 是不见了。`ops` 里只会有普通操作，用 `OcstateAct` 是因为可能遇到不认识的。
 */
export interface TableApplied {
  type: 'applied'
  seq: number
  by?: string
  ref?: number
  ops?: OcstateAct[]
  entities?: Record<string, OcstateEntity | null>
  /** 原来提的是哪种随机要求。 */
  did?: string[]
}

export type TableMessage =
  | {
    type: 'welcome'
    you: string
    token: string
    seq: number
    state: unknown
    assets: TableAsset[]
    players: TablePlayer[]
    held?: TableHeld[]
    recording: boolean
  }
  | { type: 'refused'; reason: string }
  | TableApplied
  | { type: 'rejected'; ref: number; error: string; name?: string }
  | { type: 'state'; seq: number; reason: string; state: unknown; assets: TableAsset[] }
  | { type: 'held' } & TableHeld
  | { type: 'drag'; by: string; x: number; y: number }
  | { type: 'players'; players: TablePlayer[] }
  | { type: 'recording'; on: boolean; name?: string }
  | { type: 'closed' }

export interface TableInvite {
  /** 主机的 HTTP 地址，末尾没有斜杠。 */
  base: string
  code: string
}

/** 从粘贴的文字里认出邀请地址；认不出来，或者里面没有加入码时返回 null。 */
export function parseInvite(text: string): TableInvite | null {
  const [address] = text.match(/https?:\/\/\S+/) ?? [`http://${text.trim()}`]
  try {
    const url = new URL(address)
    const code = url.searchParams.get('code')?.trim()
    return code ? { base: url.origin, code } : null
  } catch {
    return null
  }
}

export const inviteUrl = ({ base, code }: TableInvite): string => `${base}/?code=${encodeURIComponent(code)}`

/** 主机上的牌桌名；问不到就不显示。 */
export async function fetchTableName(base: string): Promise<string> {
  const info = await fetch(`${base}/octable`).then(response => response.json()).catch(() => null) as { name?: unknown } | null
  return typeof info?.name === 'string' ? info.name : ''
}
