/** 把本机 HTTP 入口收到的 MCP 请求交给协议处理，再把回答送回去。 */
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { APP_VERSION } from '../../shared/appVersion'
import { createDocumentTools } from './documentTools'
import { createExportTools } from './exportTools'
import { createWorkspaceTools } from './projectTools'
import { createMcpHandler, type McpRequest } from './mcpProtocol'
import type { McpHost } from './mcpHost'
import { MCP_INSTRUCTIONS, referenceTool } from './mcpReference'

/** 固定端口：agent 的配置里写的是地址，不能每次启动都变。 */
export const MCP_PORT = 27480
export const MCP_URL = `http://127.0.0.1:${MCP_PORT}/mcp`

export function createMcpServer(host: McpHost) {
  const handle = createMcpHandler({
    version: APP_VERSION,
    instructions: MCP_INSTRUCTIONS,
    tools: [...createWorkspaceTools(host), ...createDocumentTools(host), ...createExportTools(host), referenceTool],
  })
  let listening: Promise<() => void> | undefined
  let queue: Promise<unknown> = Promise.resolve()

  async function apply(enabled: boolean): Promise<void> {
    if (!enabled) return await invoke('stop_mcp_server')
    // 先接事件再开门，第一条请求才不会落空
    listening ??= listen<McpRequest & { id: number }>('mcp-request', async ({ payload }) => {
      await invoke('reply_mcp_request', { id: payload.id, ...(await handle(payload)) })
    })
    await listening
    await invoke('start_mcp_server', { port: MCP_PORT })
  }

  return {
    /** 开关可能连着拨几下，按先后一个个来。 */
    setEnabled(enabled: boolean): Promise<void> {
      const result = queue.then(() => apply(enabled))
      queue = result.catch(() => undefined)
      return result
    },
    dispose(): void {
      void listening?.then(stop => stop())
      void this.setEnabled(false).catch(() => undefined)
    },
  }
}
