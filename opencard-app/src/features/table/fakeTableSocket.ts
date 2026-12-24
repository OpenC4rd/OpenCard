/** 测试用的主机一端：替换全局 `WebSocket`，记下客户端发的，由测试决定回什么。 */
import type { TableMessage } from './tableProtocol'

export class FakeTableSocket {
  static opened: FakeTableSocket[] = []
  static get last(): FakeTableSocket { return FakeTableSocket.opened[FakeTableSocket.opened.length - 1]! }

  onopen: (() => void) | null = null
  onclose: (() => void) | null = null
  onmessage: ((event: { data: string }) => void) | null = null
  closed = false
  readonly sent: Record<string, unknown>[] = []

  constructor(readonly url: string) { FakeTableSocket.opened.push(this) }

  send(text: string): void { this.sent.push(JSON.parse(text) as Record<string, unknown>) }
  close(): void { this.closed = true }

  /** 主机发来一条。 */
  say(message: TableMessage): void { this.onmessage?.({ data: JSON.stringify(message) }) }
  /** 连上并同意加入。 */
  welcome(state: object, more: Partial<Extract<TableMessage, { type: 'welcome' }>> = {}): void {
    this.onopen?.()
    this.say({ type: 'welcome', you: 'p1', token: 'secret', seq: 10, state, assets: [], players: [], recording: false, ...more })
  }
  sentOf(type: string): Record<string, unknown>[] { return this.sent.filter(message => message.type === type) }
}
