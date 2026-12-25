/**
 * 主机那张牌桌在本机的副本。自己的操作先在画面上做出来，主机确认后并进副本：
 * 画面 = 已确认的牌桌 + 依次重放自己还没得到回应的操作。
 */
import type { OcstateDocument } from '../../entities/ocstate/ocstate'
import { applyOcstateOps, isOcstateOp, type OcstateAct } from '../../entities/ocstate/ocstateOps'
import type { TableApplied } from './tableProtocol'

/** 操作只改 entity，物体定义共用同一份。有一条做不成就整批不算，返回 null。 */
function applied(document: OcstateDocument, ops: readonly OcstateAct[]): OcstateDocument | null {
  // 自己看不见的事，到这里是空的
  if (!ops.length) return document
  const next = { ...document, entities: structuredClone(document.entities) }
  try {
    return applyOcstateOps(next, ops).ok ? next : null
  } catch {
    // 主机发来的操作可能缺字段
    return null
  }
}

/** 主机只说了哪些实物变成什么样。 */
function patched(document: OcstateDocument, changes: NonNullable<TableApplied['entities']>): OcstateDocument {
  const entries = Object.entries({ ...document.entities, ...changes })
  return { ...document, entities: Object.fromEntries(entries.flatMap(([id, entity]) => (entity ? [[id, entity]] : []))) }
}

export function createTableReplica() {
  let confirmed: OcstateDocument | null = null
  let seq = 0
  let pending: { ref: number; ops: readonly OcstateAct[] }[] = []
  /** 要过一份完整的、还没到；在那之前收到的操作都接不上。 */
  let behind = false
  /** 要那一份之前提的最后一个编号：那一份到的时候，它们都已经有结果了。 */
  let settledBySync = 0

  const settle = (ref: number): void => { pending = pending.filter(act => act.ref !== ref) }

  /** 洗牌和随机一面不预测；别人先动过、现在做不成的跳过，等主机答复。 */
  function visible(): OcstateDocument | null {
    let document = confirmed
    for (const { ops } of pending) if (document && ops.every(isOcstateOp)) document = applied(document, ops) ?? document
    return document
  }

  return {
    visible,
    /** 还有提了没答复的。 */
    waiting: (): boolean => pending.length > 0,
    settle,
    act: (ref: number, ops: readonly OcstateAct[]): void => { pending.push({ ref, ops }) },
    /** 接在副本后面；接不上时返回 false，要向主机要一份完整的。 */
    receive(message: TableApplied, mine: boolean): boolean {
      if (mine && message.ref !== undefined) settle(message.ref)
      if (behind || message.seq <= seq) return true
      const { ops, entities } = message
      const next = !confirmed || message.seq !== seq + 1 ? null
        : entities ? patched(confirmed, entities) : Array.isArray(ops) ? applied(confirmed, ops) : null
      if (!next) return false
      confirmed = next
      seq = message.seq
      return true
    },
    expectWhole(lastRef: number): void {
      behind = true
      settledBySync = lastRef
    },
    /** 主机发来完整的一份。重新开局、撤销这类不影响还在路上的操作，它们随后照样会有答复。 */
    replace(document: OcstateDocument, at: number, reason: string): void {
      confirmed = document
      seq = at
      behind = false
      if (reason === 'sync') pending = pending.filter(({ ref }) => ref > settledBySync)
    },
    /** 断线后不知道没答复的做没做成，以重新拿到的牌桌为准。 */
    forgetPending: (): void => { pending = [] },
  }
}
