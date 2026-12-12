import { afterEach, describe, expect, it, vi } from 'vitest'
import { generateKeyPairSync } from 'node:crypto'
import worker from './index'
import { cleanQqMessageContent } from './qq'
import { decideQqAction, QQ_TIPS } from './qqCommands'
import { bytesToHex, signQqMessage } from './qqCrypto'

const QQ_SECRET = 'test-qq-bot-secret-0123456789'
const QQ_SALT = 'test-salt'

afterEach(() => {
  vi.restoreAllMocks()
})

function createMemoryQqDb() {
  const rows = new Map<string, Record<string, unknown>>()
  const pending = new Map<string, Record<string, unknown>>()
  return {
    rows,
    pending,
    db: {
      prepare(sql: string) {
        return {
          bind(...values: unknown[]) {
            return {
              async first() {
                if (!sql.includes('FROM qq_pending')) throw new Error(`Unexpected read: ${sql}`)
                const row = pending.get(values[0] as string)
                return row && (row.expires_at as number) > (values[1] as number) ? row : null
              },
              async run() {
                if (sql.includes('INSERT OR REPLACE INTO qq_pending')) {
                  pending.set(values[0] as string, { kind: values[1], draft: values[2], expires_at: values[3] })
                  return { success: true, meta: { changes: 1 } }
                }
                if (sql.includes('DELETE FROM qq_pending')) {
                  pending.delete(values[0] as string)
                  return { success: true, meta: { changes: 1 } }
                }
                if (sql.includes('INSERT OR IGNORE INTO qq_events')) {
                  if (rows.has(values[0] as string)) return { success: true, meta: { changes: 0 } }
                  rows.set(values[0] as string, {
                    event_id: values[0],
                    sender_hash: values[1],
                    source: values[2],
                    issue_number: null,
                  })
                  return { success: true, meta: { changes: 1 } }
                }
                if (sql.includes('UPDATE qq_events')) {
                  const row = rows.get(values[1] as string)
                  if (row) row.issue_number = values[0]
                  return { success: true, meta: { changes: row ? 1 : 0 } }
                }
                if (sql.includes('DELETE FROM qq_events')) {
                  const row = rows.get(values[0] as string)
                  if (row && row.issue_number === null) rows.delete(values[0] as string)
                  return { success: true, meta: { changes: 1 } }
                }
                throw new Error(`Unexpected write: ${sql}`)
              },
            }
          },
        }
      },
    } as never,
  }
}

function createEnv(db: D1Database, rateLimited = false) {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  return {
    ALLOWED_ORIGINS: 'https://tauri.localhost',
    FEEDBACK_RATE_LIMIT: { limit: async () => ({ success: true }) },
    QQ_RATE_LIMIT: { limit: async () => ({ success: !rateLimited }) },
    RECEIPTS_DB: db,
    GITHUB_APP_ID: '12345',
    GITHUB_INSTALLATION_ID: '67890',
    GITHUB_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    GITHUB_OWNER: 'owner',
    GITHUB_REPO: 'reports',
    QQ_BOT_APP_ID: '11111111',
    QQ_BOT_CLIENT_SECRET: QQ_SECRET,
    QQ_SENDER_HASH_SALT: QQ_SALT,
  } as never
}

function createCtx() {
  const promises: Promise<unknown>[] = []
  return {
    promises,
    ctx: {
      waitUntil(promise: Promise<unknown>) { promises.push(promise) },
      passThroughOnException() {},
    } as never,
  }
}

type Captured = { issues: Record<string, unknown>[]; replies: { url: string; body: Record<string, unknown> }[] }

function stubUpstream(extra?: (url: string, init?: RequestInit) => Response | undefined): Captured {
  const captured: Captured = { issues: [], replies: [] }
  let issueNumber = 100
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const handled = extra?.(url, init)
    if (handled) return handled
    if (url.includes('/access_tokens')) return Response.json({ token: 'installation-token' })
    if (url.includes('getAppAccessToken')) return Response.json({ access_token: 'qq-token', expires_in: 7200 })
    if (url.endsWith('/issues')) {
      captured.issues.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
      issueNumber += 1
      return Response.json({ number: issueNumber })
    }
    if (url.includes('/v2/groups/') || url.includes('/v2/users/')) {
      captured.replies.push({ url, body: JSON.parse(String(init?.body)) as Record<string, unknown> })
      return Response.json({ id: 'reply-1' })
    }
    throw new Error(`Unexpected request: ${url}`)
  }))
  return captured
}

async function signedQqRequest(body: unknown, secret = QQ_SECRET, timestamp = '1725442341') {
  const rawBody = typeof body === 'string' ? body : JSON.stringify(body)
  const signature = bytesToHex(await signQqMessage(secret, new TextEncoder().encode(`${timestamp}${rawBody}`)))
  return new Request('https://worker.example/qq', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Signature-Ed25519': signature,
      'X-Signature-Timestamp': timestamp,
    },
    body: rawBody,
  })
}

const groupEvent = {
  id: 'envelope-1',
  op: 0,
  t: 'GROUP_AT_MESSAGE_CREATE',
  d: {
    id: 'ROBOT1.0_group-msg-1',
    content: ' <@BOTOPENID> 窗口拖动时卡住了',
    group_openid: 'GROUPOPENID123',
    author: { member_openid: 'MEMBEROPENID456', member_role: 'member' },
    timestamp: '2026-07-21T10:00:00+08:00',
  },
}

const c2cEvent = {
  id: 'envelope-2',
  op: 0,
  t: 'C2C_MESSAGE_CREATE',
  d: {
    id: 'ROBOT1.0_c2c-msg-1',
    content: '希望可以导出为 PDF',
    author: { user_openid: 'USEROPENID789' },
    timestamp: '2026-07-21T10:00:00+08:00',
  },
}

describe('QQ Ed25519 official vectors', () => {
  it('produces the documented op 13 signature', async () => {
    const signature = await signQqMessage(
      'DG5g3B4j9X2KOErG',
      new TextEncoder().encode('1725442341Arq0D5A61EgUu4OxUvOp'),
    )
    expect(bytesToHex(signature)).toBe(
      '87befc99c42c651b3aac0278e71ada338433ae26fcb24307bdc5ad38c1adc2d01bcfcadc0842edac85e85205028a1132afe09280305f13aa6909ffc2d652c706',
    )
  })
})

describe('QQ callback validation', () => {
  it('answers op 13 callback-address validation', async () => {
    const { db } = createMemoryQqDb()
    const env = {
      ...createEnv(db),
      QQ_BOT_CLIENT_SECRET: 'DG5g3B4j9X2KOErG',
    } as never
    const response = await worker.fetch(new Request('https://worker.example/qq', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        op: 13,
        d: { plain_token: 'Arq0D5A61EgUu4OxUvOp', event_ts: '1725442341' },
      }),
    }), env, createCtx().ctx)
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({
      plain_token: 'Arq0D5A61EgUu4OxUvOp',
      signature: '87befc99c42c651b3aac0278e71ada338433ae26fcb24307bdc5ad38c1adc2d01bcfcadc0842edac85e85205028a1132afe09280305f13aa6909ffc2d652c706',
    })
  })

  it('rejects a bad signature with 401 before creating anything', async () => {
    const { db } = createMemoryQqDb()
    const captured = stubUpstream()
    const request = await signedQqRequest(groupEvent, 'wrong-secret-wrong-secret-12')
    const response = await worker.fetch(request, createEnv(db), createCtx().ctx)
    expect(response.status).toBe(401)
    expect(captured.issues).toHaveLength(0)
  })
})

describe('QQ message intake', () => {
  it('strips a leading bot mention and truncates overlong content', () => {
    expect(cleanQqMessageContent(' <@BOT> hello ')).toBe('hello')
    expect(cleanQqMessageContent('x'.repeat(3_000))).toHaveLength(2_000)
  })

  it('creates a qq-labelled issue from a group @ message and replies passively', async () => {
    const { db, rows } = createMemoryQqDb()
    const captured = stubUpstream()
    const { ctx, promises } = createCtx()
    const request = await signedQqRequest(groupEvent)
    const response = await worker.fetch(request, createEnv(db), ctx)
    expect(response.status).toBe(200)
    await Promise.all(promises)

    expect(captured.issues).toHaveLength(1)
    expect(captured.issues[0]!.labels).toEqual(['qq'])
    expect(String(captured.issues[0]!.title)).toContain('[QQ]')
    const body = String(captured.issues[0]!.body)
    expect(body).toContain('窗口拖动时卡住了')
    expect(body).toContain('<code>group</code>')
    expect(body).not.toContain('MEMBEROPENID456')
    expect(body).not.toContain('GROUPOPENID123')
    expect(body).not.toContain('<@BOTOPENID>')
    expect(rows.get('ROBOT1.0_group-msg-1')!.issue_number).toBe(101)

    expect(captured.replies).toHaveLength(1)
    expect(captured.replies[0]!.url).toContain('/v2/groups/GROUPOPENID123/messages')
    expect(captured.replies[0]!.body).toMatchObject({
      msg_type: 0,
      content: '已收到 #101',
      msg_id: 'ROBOT1.0_group-msg-1',
      msg_seq: 1,
    })
  })

  it('creates an issue from a C2C message and replies to the user endpoint', async () => {
    const { db } = createMemoryQqDb()
    const captured = stubUpstream()
    const { ctx, promises } = createCtx()
    const request = await signedQqRequest(c2cEvent)
    const response = await worker.fetch(request, createEnv(db), ctx)
    expect(response.status).toBe(200)
    await Promise.all(promises)

    expect(captured.issues).toHaveLength(1)
    const body = String(captured.issues[0]!.body)
    expect(body).toContain('希望可以导出为 PDF')
    expect(body).toContain('<code>c2c</code>')
    expect(body).not.toContain('USEROPENID789')
    expect(captured.replies[0]!.url).toContain('/v2/users/USEROPENID789/messages')
    expect(captured.replies[0]!.body).toMatchObject({ content: '已收到 #101', msg_id: 'ROBOT1.0_c2c-msg-1' })
  })

  it('is idempotent for a redelivered event', async () => {
    const { db } = createMemoryQqDb()
    const captured = stubUpstream()
    const env = createEnv(db)
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const { ctx, promises } = createCtx()
      const response = await worker.fetch(await signedQqRequest(groupEvent), env, ctx)
      expect(response.status).toBe(200)
      await Promise.all(promises)
    }
    expect(captured.issues).toHaveLength(1)
    expect(captured.replies).toHaveLength(1)
  })

  it('ignores an empty message', async () => {
    const { db } = createMemoryQqDb()
    const captured = stubUpstream()
    const { ctx, promises } = createCtx()
    const empty = {
      ...groupEvent,
      d: { ...groupEvent.d, id: 'ROBOT1.0_empty-1', content: ' <@BOTOPENID> ' },
    }
    const response = await worker.fetch(await signedQqRequest(empty), createEnv(db), ctx)
    expect(response.status).toBe(200)
    await Promise.all(promises)
    expect(captured.issues).toHaveLength(0)
    expect(captured.replies).toHaveLength(0)
  })

  it('skips issue creation when the sender is rate limited', async () => {
    const { db, rows } = createMemoryQqDb()
    const captured = stubUpstream()
    const { ctx, promises } = createCtx()
    const response = await worker.fetch(await signedQqRequest(groupEvent), createEnv(db, true), ctx)
    expect(response.status).toBe(200)
    await Promise.all(promises)
    expect(captured.issues).toHaveLength(0)
    expect(rows.has('ROBOT1.0_group-msg-1')).toBe(false)
  })
})

describe('QQ command decisions', () => {
  it('answers fixed commands', () => {
    expect(decideQqAction('/help', null).reply).toContain('/feature')
    expect(decideQqAction('/download', null).reply).toContain('releases/latest')
    expect(decideQqAction('/tip', null, { random: () => 0 }).reply).toBe(QQ_TIPS[0])
    expect(decideQqAction('/tip', null, { random: () => 0.999 }).reply).toBe(QQ_TIPS.at(-1))
    expect(decideQqAction('/status 5', null).reply).toContain('不认识这个指令')
  })

  it('files /feature with content straight away, or waits for the next message', () => {
    expect(decideQqAction('/FEATURE 导出 PDF', null)).toEqual({
      submit: { labels: ['qq', 'feature'], content: '导出 PDF' },
      pending: null,
    })
    expect(decideQqAction('/feature', null).pending).toEqual({ kind: 'feature', draft: '' })
    expect(decideQqAction('导出 PDF', { kind: 'feature', draft: '' }).submit).toEqual({
      labels: ['qq', 'feature'],
      content: '导出 PDF',
    })
  })

  it('asks for the version before filing a bug, even when the description has numbers', () => {
    expect(decideQqAction('/bug', null).pending).toEqual({ kind: 'bug-describe', draft: '' })
    const afterDescribe = decideQqAction('放大到 1.5 倍后卡住', { kind: 'bug-describe', draft: '' })
    expect(afterDescribe.submit).toBeUndefined()
    expect(afterDescribe.pending).toEqual({ kind: 'bug-version', draft: '放大到 1.5 倍后卡住' })
    expect(decideQqAction('/bug 拖动卡住', null).pending).toEqual({ kind: 'bug-version', draft: '拖动卡住' })
  })

  it('files the bug once a version arrives, re-asks otherwise, and lets users say unknown', () => {
    const pending = { kind: 'bug-version', draft: '拖动卡住' } as const
    expect(decideQqAction('我用的是 v0.5.1', pending).submit).toEqual({
      labels: ['qq', 'bug'],
      content: '拖动卡住',
      version: '0.5.1',
    })
    const reask = decideQqAction('最新版', pending)
    expect(reask.submit).toBeUndefined()
    expect(reask.pending).toBeUndefined()
    expect(reask.reply).toContain('没看出版本号')
    expect(decideQqAction('不知道', pending).submit).toEqual({
      labels: ['qq', 'bug', 'no-version'],
      content: '拖动卡住',
      version: null,
    })
  })

  it('refuses /feature and /bug in groups but still answers the other commands', () => {
    for (const command of ['/feature', '/bug 拖动卡住', '/FEATURE 导出']) {
      expect(decideQqAction(command, null, { source: 'group' })).toEqual({ reply: '功能请求和 bug 反馈请私聊我提交，群里不支持。' })
    }
    expect(decideQqAction('/help', null, { source: 'group' }).reply).toContain('仅私聊')
    expect(decideQqAction('/download', null, { source: 'group' }).reply).toContain('releases/latest')
  })

  it('treats plain text without pending state as a suggestion', () => {
    expect(decideQqAction('希望加个功能', null).submit).toEqual({ labels: ['qq'], content: '希望加个功能' })
  })
})

describe('QQ guided conversation', () => {
  function conversation() {
    const memory = createMemoryQqDb()
    const captured = stubUpstream()
    const env = createEnv(memory.db)
    let counter = 0
    return {
      ...memory,
      captured,
      async say(content: string) {
        counter += 1
        const { ctx, promises } = createCtx()
        const event = { ...c2cEvent, d: { ...c2cEvent.d, id: `conv-${counter}`, content } }
        const response = await worker.fetch(await signedQqRequest(event), env, ctx)
        expect(response.status).toBe(200)
        await Promise.all(promises)
        return String(captured.replies.at(-1)!.body.content)
      },
    }
  }

  it('walks /bug through description and version into one labelled issue', async () => {
    const chat = conversation()
    expect(await chat.say('/bug')).toContain('请描述遇到的问题')
    expect(await chat.say('窗口拖动时卡住了')).toContain('关于 OpenCard')
    expect(chat.captured.issues).toHaveLength(0)
    expect(await chat.say('0.5.1')).toBe('已收到 #101')
    expect(chat.captured.issues).toHaveLength(1)
    expect(chat.captured.issues[0]!.labels).toEqual(['qq', 'bug'])
    expect(String(chat.captured.issues[0]!.body)).toContain('<code>0.5.1</code>')
    expect(String(chat.captured.issues[0]!.body)).toContain('窗口拖动时卡住了')
    expect(chat.pending.size).toBe(0)
    // Back to normal: the next plain message is just a suggestion.
    await chat.say('随便说一句')
    expect(chat.captured.issues[1]!.labels).toEqual(['qq'])
  })

  it('files /feature from the next message', async () => {
    const chat = conversation()
    expect(await chat.say('/feature')).toContain('直接回复你的想法')
    expect(await chat.say('希望可以导出为 PDF')).toBe('已收到 #101')
    expect(chat.captured.issues[0]!.labels).toEqual(['qq', 'feature'])
    expect(String(chat.captured.issues[0]!.body)).not.toContain('Version')
  })

  it('ignores an expired pending state', async () => {
    const chat = conversation()
    await chat.say('/feature')
    for (const row of chat.pending.values()) row.expires_at = 1
    await chat.say('希望可以导出为 PDF')
    expect(chat.captured.issues[0]!.labels).toEqual(['qq'])
  })
})
