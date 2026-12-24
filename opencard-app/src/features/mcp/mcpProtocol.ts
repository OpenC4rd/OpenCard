/**
 * MCP 的消息处理：一条请求进，一个 HTTP 回答出，不记会话。
 * 2026-07-28 起没有握手，每条请求自带版本；更早的客户端先发 `initialize`。两种都接。
 */
import { isRecord } from '../../shared/model/record'
import { describeError } from '../../shared/model/error'
import { findSchemaProblem, type McpTool } from './mcpTool'

const MODERN_VERSION = '2026-07-28'
const LEGACY_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26']
const SUPPORTED_VERSIONS = [MODERN_VERSION, ...LEGACY_VERSIONS]
const META_VERSION = 'io.modelcontextprotocol/protocolVersion'
const META_CAPABILITIES = 'io.modelcontextprotocol/clientCapabilities'
const META_SERVER = 'io.modelcontextprotocol/serverInfo'

export type McpRequest = {
  body: string
  protocolVersion?: string | null
  method?: string | null
  name?: string | null
}
export type McpResponse = { status: number; body: string }

export type McpServerOptions = {
  version: string
  instructions: string
  tools: readonly McpTool[]
}

class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly status = 200,
    readonly data?: unknown,
  ) {
    super(message)
  }
}

/** 名字里有非 ASCII 字符时，头里写的是 `=?base64?…?=`。 */
function decodeHeader(value: string): string {
  const encoded = /^=\?base64\?(.*)\?=$/.exec(value)?.[1]
  if (encoded === undefined) return value
  try {
    return new TextDecoder().decode(Uint8Array.from(atob(encoded), character => character.charCodeAt(0)))
  } catch {
    return value
  }
}

export function createMcpHandler({ version, instructions, tools }: McpServerOptions) {
  const serverInfo = { name: 'opencard', title: 'OpenCard', version }
  const capabilities = { tools: {} }
  let writes: Promise<unknown> = Promise.resolve()

  async function callTool(params: Record<string, unknown>) {
    const tool = tools.find(candidate => candidate.name === params.name)
    if (!tool) throw new RpcError(-32602, `Unknown tool: ${String(params.name)}`)
    const args = params.arguments ?? {}
    try {
      const problem = findSchemaProblem(tool.inputSchema, args)
      if (problem) throw new Error(problem)
      const run = () => tool.run(args as Record<string, unknown>)
      const result = tool.readOnly ? run() : writes.then(run)
      if (!tool.readOnly) writes = result.catch(() => undefined)
      const { data, images = [] } = await result
      return {
        content: [
          { type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data) },
          ...images.map(image => ({ type: 'image', ...image })),
        ],
      }
    } catch (error) {
      return { content: [{ type: 'text', text: describeError(error) }], isError: true }
    }
  }

  function checkModernRequest(request: McpRequest, method: string, params: Record<string, unknown>, meta: Record<string, unknown>): void {
    const requested = meta[META_VERSION]
    if (typeof requested !== 'string' || !isRecord(meta[META_CAPABILITIES])) {
      throw new RpcError(-32602, `_meta must carry ${META_VERSION} and ${META_CAPABILITIES}`, 400)
    }
    const mismatch =
      request.protocolVersion !== requested
        ? 'MCP-Protocol-Version'
        : request.method !== method
          ? 'Mcp-Method'
          : method === 'tools/call' && decodeHeader(request.name ?? '') !== params.name
            ? 'Mcp-Name'
            : null
    if (mismatch) throw new RpcError(-32020, `Header mismatch: ${mismatch} is missing or differs from the request body`, 400)
    if (requested !== MODERN_VERSION) {
      throw new RpcError(-32022, 'Unsupported protocol version', 400, { supported: SUPPORTED_VERSIONS, requested })
    }
  }

  function dispatch(method: string, params: Record<string, unknown>, modern: boolean): unknown {
    if (method === 'tools/list') {
      return {
        tools: tools.map(tool => ({
          name: tool.name,
          title: tool.title,
          description: tool.description,
          inputSchema: tool.inputSchema,
          annotations: {
            readOnlyHint: tool.readOnly ?? false,
            ...(tool.readOnly ? {} : { destructiveHint: tool.destructive ?? false }),
            openWorldHint: false,
          },
        })),
        ...(modern ? { ttlMs: 0, cacheScope: 'private' } : {}),
      }
    }
    if (method === 'tools/call') return callTool(params)
    if (modern && method === 'server/discover') {
      return { supportedVersions: SUPPORTED_VERSIONS, capabilities, instructions, ttlMs: 0, cacheScope: 'private' }
    }
    if (!modern && method === 'ping') return {}
    if (!modern && method === 'initialize') {
      const requested = String(params.protocolVersion)
      return {
        protocolVersion: LEGACY_VERSIONS.includes(requested) ? requested : LEGACY_VERSIONS[0],
        capabilities,
        serverInfo,
        instructions,
      }
    }
    throw new RpcError(-32601, `Method not found: ${method}`, modern ? 404 : 200)
  }

  return async function handle(request: McpRequest): Promise<McpResponse> {
    let id: unknown = null
    const failure = (error: RpcError): McpResponse => ({
      status: error.status,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id,
        error: { code: error.code, message: error.message, ...(error.data === undefined ? {} : { data: error.data }) },
      }),
    })
    try {
      let message: unknown
      try {
        message = JSON.parse(request.body)
      } catch {
        throw new RpcError(-32700, 'Parse error', 400)
      }
      if (!isRecord(message) || message.jsonrpc !== '2.0') throw new RpcError(-32600, 'Invalid request', 400)
      // 通知，以及对服务器请求的回答：都不用回
      if (message.id === undefined || typeof message.method !== 'string') {
        if (typeof message.method !== 'string' && !('result' in message) && !('error' in message))
          throw new RpcError(-32600, 'Invalid request', 400)
        return { status: 202, body: '' }
      }
      id = message.id
      const params = isRecord(message.params) ? message.params : {}
      const meta = isRecord(params._meta) ? params._meta : {}
      const legacyVersion = request.protocolVersion ?? LEGACY_VERSIONS[2]!
      const modern = message.method !== 'initialize' && (META_VERSION in meta || request.protocolVersion === MODERN_VERSION)
      if (modern) checkModernRequest(request, message.method, params, meta)
      else if (message.method !== 'initialize' && !LEGACY_VERSIONS.includes(legacyVersion)) {
        throw new RpcError(-32022, 'Unsupported protocol version', 400, { supported: SUPPORTED_VERSIONS, requested: legacyVersion })
      }
      const result = (await dispatch(message.method, params, modern)) as Record<string, unknown>
      return {
        status: 200,
        body: JSON.stringify({
          jsonrpc: '2.0',
          id,
          result: modern ? { resultType: 'complete', ...result, _meta: { [META_SERVER]: serverInfo } } : result,
        }),
      }
    } catch (error) {
      return failure(error instanceof RpcError ? error : new RpcError(-32603, describeError(error), 500))
    }
  }
}
