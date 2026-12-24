import { createInstallationToken, createIssue } from './githubClient'
import { bytesToHex, hexToBytes, signQqMessage, verifyQqMessage } from './qqCrypto'
import { sendQqPassiveText, type QqTarget } from './qqClient'
import { decideQqAction, QQ_PENDING_TTL_SECONDS } from './qqCommands'
import {
  clearQqPending, getQqPending, hashQqSender, recordQqEventIssue, releaseQqEvent, setQqPending, tryClaimQqEvent,
} from './qqStore'

const MAX_BODY_BYTES = 80_000
const MAX_MESSAGE_CHARS = 2_000
const textEncoder = new TextEncoder()

type QqEvent = {
  source: 'group' | 'c2c'
  content: string
  senderOpenid: string
  target: QqTarget
  msgId: string
  dedupeId: string | null
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  })
}

// op 12 HTTP Callback ACK
function ack(): Response {
  return json({ op: 12, d: 0 })
}

export async function handleQqRequest(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
  const rawBytes = new Uint8Array(await request.arrayBuffer())
  if (rawBytes.byteLength > MAX_BODY_BYTES) return json({ error: 'payload_too_large' }, 413)
  let payload: Record<string, unknown>
  try {
    payload = JSON.parse(new TextDecoder().decode(rawBytes)) as Record<string, unknown>
  } catch {
    return json({ error: 'invalid_json' }, 400)
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return json({ error: 'invalid_json' }, 400)

  if (payload.op === 13) return await handleValidation(env, payload)
  if (payload.op !== 0) return json({ error: 'unsupported_op' }, 400)

  const timestamp = request.headers.get('X-Signature-Timestamp') ?? ''
  const signatureHex = request.headers.get('X-Signature-Ed25519') ?? ''
  const signature = hexToBytes(signatureHex)
  const message = new Uint8Array(textEncoder.encode(timestamp).length + rawBytes.length)
  message.set(textEncoder.encode(timestamp))
  message.set(rawBytes, textEncoder.encode(timestamp).length)
  if (!signature || !(await verifyQqMessage(env.QQ_BOT_CLIENT_SECRET, message, signature))) {
    return json({ error: 'invalid_signature' }, 401)
  }

  const event = parseQqEvent(payload)
  if (!event) return ack()

  const senderHash = await hashQqSender(env.QQ_SENDER_HASH_SALT, event.senderOpenid)
  if (event.dedupeId) {
    const claimed = await tryClaimQqEvent(env.RECEIPTS_DB, event.dedupeId, senderHash, event.source)
    if (!claimed) return ack()
  }

  if (env.QQ_RATE_LIMIT) {
    const limited = await env.QQ_RATE_LIMIT.limit({ key: `qq:${senderHash}` })
    if (!limited.success) {
      if (event.dedupeId) await releaseQqEvent(env.RECEIPTS_DB, event.dedupeId)
      return ack()
    }
  }

  const task = processQqEvent(env, event, senderHash).catch(async (error) => {
    if (event.dedupeId && !(error instanceof Error && (error as { issueCreated?: boolean }).issueCreated)) {
      await releaseQqEvent(env.RECEIPTS_DB, event.dedupeId).catch(() => {})
    }
    console.error(JSON.stringify({
      event: 'qq_feedback_failure',
      message: error instanceof Error ? error.message : 'Unknown QQ feedback error',
    }))
  })
  if (ctx) ctx.waitUntil(task)
  else await task
  return ack()
}

async function handleValidation(env: Env, payload: Record<string, unknown>): Promise<Response> {
  const data = payload.d
  if (!data || typeof data !== 'object' || Array.isArray(data)) return json({ error: 'invalid_validation' }, 400)
  const record = data as Record<string, unknown>
  if (typeof record.plain_token !== 'string' || typeof record.event_ts !== 'string') {
    return json({ error: 'invalid_validation' }, 400)
  }
  const signature = await signQqMessage(
    env.QQ_BOT_CLIENT_SECRET,
    textEncoder.encode(`${record.event_ts}${record.plain_token}`),
  )
  return json({ plain_token: record.plain_token, signature: bytesToHex(signature) })
}

export function cleanQqMessageContent(content: string): string {
  let text = content
  // Newer docs say the bot mention prefix is already stripped; older
  // payloads may still carry a leading <@...> token. Strip leading ones.
  for (;;) {
    const trimmed = text.trimStart()
    const match = /^<@[^>\s]+>\s*/.exec(trimmed)
    if (!match) return trimmed.trim().slice(0, MAX_MESSAGE_CHARS)
    text = trimmed.slice(match[0].length)
  }
}

function parseQqEvent(payload: Record<string, unknown>): QqEvent | null {
  const data = payload.d
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null
  const d = data as Record<string, unknown>
  const author = (d.author && typeof d.author === 'object' && !Array.isArray(d.author))
    ? d.author as Record<string, unknown>
    : {}
  const msgId = typeof d.id === 'string' ? d.id : ''
  const envelopeId = typeof payload.id === 'string' ? payload.id : null
  const dedupeId = msgId || envelopeId
  const rawContent = typeof d.content === 'string' ? d.content : ''
  const content = cleanQqMessageContent(rawContent)
  if (!content || !msgId) return null

  if (payload.t === 'GROUP_AT_MESSAGE_CREATE') {
    const senderOpenid = typeof author.member_openid === 'string' ? author.member_openid
      : typeof author.id === 'string' ? author.id : ''
    const groupOpenid = typeof d.group_openid === 'string' ? d.group_openid : ''
    if (!senderOpenid || !groupOpenid) return null
    return {
      source: 'group',
      content,
      senderOpenid,
      target: { kind: 'group', groupOpenid },
      msgId,
      dedupeId,
    }
  }

  if (payload.t === 'C2C_MESSAGE_CREATE') {
    const senderOpenid = typeof author.user_openid === 'string' ? author.user_openid
      : typeof author.id === 'string' ? author.id : ''
    if (!senderOpenid) return null
    return {
      source: 'c2c',
      content,
      senderOpenid,
      target: { kind: 'c2c', userOpenid: senderOpenid },
      msgId,
      dedupeId,
    }
  }

  return null
}

async function processQqEvent(env: Env, event: QqEvent, senderHash: string): Promise<void> {
  const nowSeconds = Math.floor(Date.now() / 1000)
  const pending = event.source === 'group' || event.content.startsWith('/') ? null : await getQqPending(env.RECEIPTS_DB, senderHash, nowSeconds)
  const action = decideQqAction(event.content, pending, { source: event.source })
  let reply = action.reply ?? ''
  if (action.submit) {
    const { labels, content, version } = action.submit
    const installationToken = await createInstallationToken(env)
    const issue = await createIssue(env, installationToken, {
      title: qqIssueTitle(content),
      body: qqIssueBody({ source: event.source, content, version }, senderHash),
      labels,
    })
    if (event.dedupeId) await recordQqEventIssue(env.RECEIPTS_DB, event.dedupeId, issue.number)
    reply = `已收到 #${issue.number}`
  }
  if (action.pending === null) await clearQqPending(env.RECEIPTS_DB, senderHash)
  else if (action.pending) {
    await setQqPending(env.RECEIPTS_DB, senderHash, action.pending, nowSeconds + QQ_PENDING_TTL_SECONDS)
  }
  try {
    await sendQqPassiveText(env, event.target, reply, event.msgId)
  } catch (error) {
    // The issue is created; keep the dedupe claim so a redelivery cannot duplicate it.
    const tagged = error instanceof Error ? error : new Error('Unknown QQ reply error')
    ;(tagged as { issueCreated?: boolean }).issueCreated = true
    throw tagged
  }
}

export function qqIssueTitle(content: string): string {
  const summary = content.split('\n', 1)[0]!.trim().replace(/@/g, '＠')
  return `[QQ] ${summary}`.slice(0, 120)
}

export function qqIssueBody(
  event: Pick<QqEvent, 'source' | 'content'> & { version?: string | null },
  senderHash: string,
): string {
  return [
    `<!-- OpenCard QQ feedback -->`,
    `- Source: <code>${escapeHtml(event.source)}</code>`,
    `- Sender hash: <code>${escapeHtml(senderHash)}</code>`,
    ...(event.version === undefined ? [] : [`- Version: ${event.version === null ? 'not provided' : `<code>${escapeHtml(event.version)}</code>`}`]),
    '',
    `## Message\n<pre>${escapeHtml(event.content)}</pre>`,
  ].join('\n')
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>]/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[character]!)
}
