/**
 * 牌桌客户端：连上主机、对齐牌桌、断线重连、下载图片。自己开的和别人的牌桌都用它，不需要项目，也不碰界面。
 * 只用浏览器自带的能力。协议见 docs/牌桌协议.md。
 */
import { shallowRef, type ShallowRef } from 'vue'
import { normalizeOcstate, type OcstateDocument } from '../../entities/ocstate/ocstate'
import type { OcstateAct, OcstateRandomOp } from '../../entities/ocstate/ocstateOps'
import { createTableAssets, loadImage } from './tableAssets'
import {
  TABLE_PROTOCOL_VERSION,
  type TableAsset, type TableControl, type TableHeld, type TableInvite, type TableMessage, type TablePlayer,
} from './tableProtocol'
import { createTableReplica } from './tableReplica'

/** 局域网里填错地址时，系统要很久才会放弃。 */
const CONNECT_TIMEOUT_MS = 8000
/** 提了要求这么久没有任何消息，当作断线：网线拔掉时浏览器自己发现不了。 */
const REPLY_TIMEOUT_MS = 10_000
const MAX_RETRY_DELAY_MS = 10_000
/** 自己做的事这么久没得到答复，就说一声网络慢。 */
const SLOW_MS = 500
/** 拖着的时候隔这么久报一次位置。 */
const DRAG_EVERY_MS = 40

/** `offline` 会自动重连；`failed`（一次都没连上）、`refused` 和 `closed` 不会再连。 */
export type TableStatus = 'connecting' | 'online' | 'offline' | 'failed' | 'refused' | 'closed'

/** 主机随机出来的结果。 */
export interface TableOutcome {
  kind: OcstateRandomOp['type']
  by: TablePlayer | undefined
  mine: boolean
  ops: readonly OcstateAct[]
}

interface TableClientOptions extends TableInvite {
  name: string
  /** 只有启动主机的一方才有。 */
  hostKey?: string
  onRejected?: (error: string, name: string) => void
  load?: (url: string) => Promise<void>
}

export type TableClient = ReturnType<typeof createTableClient>
let clients = 0

export function createTableClient({ base, code, name, hostKey, onRejected, load = loadImage }: TableClientOptions) {
  const status = shallowRef<TableStatus>('connecting')
  const refusal = shallowRef('')
  /** 现在该画成的样子；图片还是哈希。 */
  const document: ShallowRef<OcstateDocument | null> = shallowRef(null)
  const you = shallowRef('')
  const players = shallowRef<readonly TablePlayer[]>([])
  const recording = shallowRef<{ on: boolean; name?: string }>({ on: false })
  /** 开局以后有人动过。 */
  const touched = shallowRef(false)
  const outcome = shallowRef<TableOutcome | null>(null)
  /** 别人手里拿着的。 */
  const held = shallowRef<readonly TableHeld[]>([])
  /** 自己做的事迟迟没有答复。 */
  const slow = shallowRef(false)

  const replica = createTableReplica()
  const assetUrl = (hash: string): string => `${base}/assets/${encodeURIComponent(hash)}`
  const assets = createTableAssets(hash => load(assetUrl(hash)), progress => send({ type: 'assets', ...progress }))
  let socket: WebSocket | null = null
  let token: string | undefined
  let lastRef = 0
  let attempts = 0
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  let silenceTimer: ReturnType<typeof setTimeout> | undefined
  let slowTimer: ReturnType<typeof setTimeout> | undefined

  function send(message: object): void {
    if (status.value === 'online') socket?.send(JSON.stringify(message))
  }
  function ask(message: object): void {
    if (status.value !== 'online') return
    send(message)
    silenceTimer ??= setTimeout(lost, REPLY_TIMEOUT_MS)
  }
  function heard(): void {
    clearTimeout(silenceTimer)
    silenceTimer = undefined
  }
  const refresh = (): void => { document.value = replica.visible() }
  /** 有答复了就重新计时；都答复了就不等了。 */
  function watchReplies(): void {
    clearTimeout(slowTimer)
    if (!replica.waiting()) slow.value = false
    else slowTimer = setTimeout(() => { slow.value = true }, SLOW_MS)
  }

  // ---- 拿在手里 ----
  let holding = ''
  let dragTimer: ReturnType<typeof setTimeout> | undefined
  let dragged: { x: number; y: number } | null = null
  function sendDrag(): void {
    dragTimer = undefined
    if (!dragged) return
    send({ type: 'drag', ...dragged })
    dragged = null
    dragTimer = setTimeout(sendDrag, DRAG_EVERY_MS)
  }
  function setHeld(next: TableHeld): void {
    if (next.by === you.value) return
    held.value = [...held.value.filter(({ by }) => by !== next.by), ...(next.ids.length ? [next] : [])]
  }

  function drop(): void {
    heard()
    clearTimeout(retryTimer)
    clearTimeout(slowTimer)
    slow.value = false
    if (!socket) return
    // 断掉的连接可能过很久才报关闭，不再听它的
    socket.onmessage = socket.onclose = null
    socket.close()
    socket = null
  }
  function finish(next: 'failed' | 'refused' | 'closed'): void {
    drop()
    assets.stop()
    status.value = next
  }
  function lost(): void {
    if (!token) return finish('failed')
    drop()
    status.value = 'offline'
    retryTimer = setTimeout(connect, Math.min(1000 * 2 ** attempts, MAX_RETRY_DELAY_MS))
    attempts += 1
  }

  function connect(): void {
    const opened = socket = new WebSocket(`${base.replace(/^http/, 'ws')}/ws`)
    silenceTimer = setTimeout(lost, CONNECT_TIMEOUT_MS)
    opened.onopen = () => opened.send(JSON.stringify({ type: 'join', version: TABLE_PROTOCOL_VERSION, name, code, token, hostKey }))
    opened.onclose = lost
    opened.onmessage = ({ data }) => {
      heard()
      try {
        receive(JSON.parse(String(data)) as TableMessage)
      } catch (error) {
        console.error('[table] 主机发来的消息处理不了', error)
      }
    }
  }

  /** 主机发来完整的一份。 */
  function replace(state: unknown, seq: number, reason: string, list: readonly TableAsset[]): void {
    const read = normalizeOcstate(state)
    // 主机保证合法；真读不出来就空着，画布会说明没有可显示的
    replica.replace(read.ok ? read.file as OcstateDocument : { format: 'ocstate', version: 1, objects: {}, entities: {} }, seq, reason)
    refresh()
    watchReplies()
    assets.want(list.map(({ hash }) => hash))
  }

  function receive(message: TableMessage): void {
    switch (message.type) {
      case 'welcome':
        // 重连以后同一个编号不能指两件事，所以 lastRef 不归零
        replica.forgetPending()
        attempts = 0
        token = message.token
        you.value = message.you
        players.value = message.players
        recording.value = { on: message.recording }
        status.value = 'online'
        // 断线时手里的已经算放下了，还拖着就重新拿
        holding = ''
        held.value = (message.held ?? []).filter(({ by }) => by !== message.you)
        return replace(message.state, message.seq, 'welcome', message.assets)
      case 'refused':
        refusal.value = message.reason
        return finish('refused')
      case 'closed':
        return finish('closed')
      case 'state':
        if (message.reason === 'restart') touched.value = false
        else if (message.reason === 'undo' || message.reason === 'redo') touched.value = true
        return replace(message.state, message.seq, message.reason, message.assets)
      case 'applied': {
        const mine = message.by === you.value
        if (!replica.receive(message, mine)) {
          ask({ type: 'sync' })
          replica.expectWhole(lastRef)
        }
        touched.value = true
        // 拿着的被挪走或删掉，就是放下了；要和牌桌一起变，不然会先闪到新位置
        const hand = held.value.find(({ by }) => by === message.by)
        const ops = message.ops ?? []
        const placed = new Set(ops.flatMap(op => (op.type === 'move' || op.type === 'delete' ? [op.id] : [])))
        // 只说了结果的，看不出放下了哪些，就当都放下了
        if (hand) setHeld({ ...hand, ids: message.entities ? [] : hand.ids.filter(id => !placed.has(id)) })
        refresh()
        if (mine) watchReplies()
        for (const kind of ['shuffle', 'roll'] as const) {
          if (message.did?.includes(kind)) {
            outcome.value = { kind, mine, by: players.value.find(({ id }) => id === message.by), ops }
          }
        }
        return
      }
      case 'rejected':
        replica.settle(message.ref)
        refresh()
        watchReplies()
        return onRejected?.(message.error, message.name ?? '')
      case 'held':
        return setHeld(message)
      case 'drag': {
        const hand = held.value.find(({ by }) => by === message.by)
        if (hand) setHeld({ ...hand, x: message.x, y: message.y })
        return
      }
      case 'players':
        players.value = message.players
        return
      case 'recording':
        recording.value = { on: message.on, name: message.name }
    }
  }

  connect()
  return {
    id: ++clients,
    base, status, refusal, document, you, players, recording, touched, outcome, slow, held, assetUrl,
    loadedAssets: assets.loaded,
    /** 做这几件事；洗牌和随机一面要等主机出结果，其余的先在画面上做出来。没连着时返回 false。 */
    act(ops: readonly OcstateAct[]): boolean {
      if (status.value !== 'online') return false
      lastRef += 1
      ask({ type: 'act', ref: lastRef, do: ops })
      if (!replica.waiting()) slowTimer = setTimeout(() => { slow.value = true }, SLOW_MS)
      replica.act(lastRef, ops)
      refresh()
      return true
    },
    /** 手里拿着这些，离开原处这么远；空的就是放下。 */
    hold(ids: readonly string[], x: number, y: number): void {
      const key = JSON.stringify(ids)
      if (key === holding || (!holding && !ids.length)) {
        if (!ids.length) return
        dragged = { x, y }
        if (!dragTimer) sendDrag()
        return
      }
      holding = ids.length ? key : ''
      dragged = null
      lastRef += 1
      send({ type: 'hold', ref: lastRef, ids, x, y })
    },
    control(what: TableControl): void {
      lastRef += 1
      ask({ type: 'control', ref: lastRef, do: what })
    },
    leave: (): void => finish('closed'),
  }
}
