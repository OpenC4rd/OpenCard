import { describe, expect, it } from 'vitest'
import { createMcpHandler, type McpRequest } from './mcpProtocol'
import { defineTool, McpToolError } from './mcpTool'

const MODERN = '2026-07-28'
const META = {
  'io.modelcontextprotocol/protocolVersion': MODERN,
  'io.modelcontextprotocol/clientCapabilities': {},
}

const running: string[] = []
const handle = createMcpHandler({
  version: '1.0.0', instructions: 'Read me', tools: [
    defineTool<{ text: string }>({
      name: 'echo', title: 'Echo', readOnly: true, description: '', properties: { text: { type: 'string' } }, required: ['text'],
      run: async ({ text }) => ({ data: { text }, images: [{ data: 'AAAA', mimeType: 'image/png' }] }),
    }),
    defineTool<{ label: string }>({
      name: 'write', title: 'Write', description: '', properties: { label: { type: 'string' } },
      run: async ({ label }) => {
        running.push(`${label} start`)
        await new Promise(resolve => setTimeout(resolve))
        running.push(`${label} end`)
        if (label === 'bad') throw new McpToolError('No such file')
        return { data: 'done' }
      },
    }),
  ],
})

async function send(method: string, params: object = {}, headers: Omit<McpRequest, 'body'> = { protocolVersion: '2025-11-25' }) {
  const { status, body } = await handle({ body: JSON.stringify({ jsonrpc: '2.0', id: 7, method, params }), ...headers })
  return { status, ...JSON.parse(body) }
}
const modern = (method: string, params: object = {}, name?: string) => (
  send(method, { ...params, _meta: META }, { protocolVersion: MODERN, method, name })
)

describe('MCP protocol', () => {
  it('serves clients that open with a handshake', async () => {
    expect(await send('initialize', { protocolVersion: '2025-06-18' }, {})).toMatchObject({
      status: 200, id: 7, result: { protocolVersion: '2025-06-18', instructions: 'Read me', serverInfo: { name: 'opencard' } },
    })
    expect((await send('tools/list')).result.tools.map((tool: { name: string }) => tool.name)).toEqual(['echo', 'write'])
    expect(await handle({ body: '{"jsonrpc":"2.0","method":"notifications/initialized"}' })).toEqual({ status: 202, body: '' })
  })

  it('serves clients that send their version with every request', async () => {
    expect((await modern('server/discover')).result).toMatchObject({ resultType: 'complete', instructions: 'Read me' })
    expect((await modern('tools/call', { name: 'echo', arguments: { text: 'hi' } }, 'echo')).result.content).toEqual([
      { type: 'text', text: '{"text":"hi"}' }, { type: 'image', data: 'AAAA', mimeType: 'image/png' },
    ])
  })

  it('refuses headers that differ from the body, and versions it does not know', async () => {
    expect(await modern('tools/call', { name: 'echo' }, 'write')).toMatchObject({ status: 400, error: { code: -32020 } })
    expect(await send('tools/list', {}, { protocolVersion: '1999-01-01' })).toMatchObject({ status: 400, error: { code: -32022 } })
    expect(await modern('tasks/list')).toMatchObject({ status: 404, error: { code: -32601 } })
  })

  it('tells the agent what was wrong with a call', async () => {
    expect((await send('tools/call', { name: 'echo', arguments: { txt: 'hi' } })).result).toEqual({
      isError: true, content: [{ type: 'text', text: 'arguments.text is required' }],
    })
  })

  it('runs changes one after another, also after a failure', async () => {
    const results = await Promise.all(['bad', 'good'].map(label => send('tools/call', { name: 'write', arguments: { label } })))

    expect(running).toEqual(['bad start', 'bad end', 'good start', 'good end'])
    expect(results.map(({ result }) => result.content[0].text)).toEqual(['No such file', 'done'])
  })
})
