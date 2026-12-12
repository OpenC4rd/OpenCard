type QqTarget =
  | { kind: 'group'; groupOpenid: string }
  | { kind: 'c2c'; userOpenid: string }

let cachedToken: { token: string; expiresAt: number } | null = null

export async function createQqAccessToken(env: Env): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) return cachedToken.token
  const response = await fetch('https://api.bot.qq.com/app/getAppAccessToken', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ appId: env.QQ_BOT_APP_ID, clientSecret: env.QQ_BOT_CLIENT_SECRET }),
  })
  if (!response.ok) throw new Error(`QQ access token request failed (${response.status})`)
  const body: unknown = await response.json()
  if (!body || typeof body !== 'object') throw new Error('QQ access token response was invalid')
  const record = body as Record<string, unknown>
  // Official docs: business failures still return HTTP 200 with a `code`.
  if (typeof record.access_token !== 'string' || !record.access_token) {
    throw new Error('QQ access token response did not contain access_token')
  }
  const expiresIn = Number(record.expires_in ?? 7200)
  cachedToken = {
    token: record.access_token,
    expiresAt: Date.now() + (Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 7200) * 1000,
  }
  return cachedToken.token
}

export async function sendQqPassiveText(
  env: Env,
  target: QqTarget,
  content: string,
  msgId: string,
): Promise<void> {
  const token = await createQqAccessToken(env)
  const url = target.kind === 'group'
    ? `https://api.bot.qq.com/v2/groups/${encodeURIComponent(target.groupOpenid)}/messages`
    : `https://api.bot.qq.com/v2/users/${encodeURIComponent(target.userOpenid)}/messages`
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `QQBot ${token}`,
      'Content-Type': 'application/json; charset=utf-8',
    },
    body: JSON.stringify({ msg_type: 0, content, msg_id: msgId, msg_seq: 1 }),
  })
  if (!response.ok) throw new Error(`QQ passive reply failed (${response.status})`)
}

export type { QqTarget }
