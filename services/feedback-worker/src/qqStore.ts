/** Salted SHA-256 of a sender openid, truncated. Raw openids are never stored. */
export async function hashQqSender(salt: string, openid: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`${salt}:${openid}`) as BufferSource,
  )
  const hex = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
  return hex.slice(0, 32)
}

/** Atomically claim an event id. Returns false when the event was already processed. */
export async function tryClaimQqEvent(
  db: D1Database,
  eventId: string,
  senderHash: string,
  source: 'group' | 'c2c',
): Promise<boolean> {
  const result = await db.prepare(`
    INSERT OR IGNORE INTO qq_events (event_id, sender_hash, source)
    VALUES (?, ?, ?)
  `).bind(eventId, senderHash, source).run()
  return (result.meta?.changes ?? 0) > 0
}

export async function recordQqEventIssue(db: D1Database, eventId: string, issueNumber: number): Promise<void> {
  await db.prepare('UPDATE qq_events SET issue_number = ? WHERE event_id = ?')
    .bind(issueNumber, eventId).run()
}

/** Release a claim whose issue was never created, so a redelivery can retry. */
export async function releaseQqEvent(db: D1Database, eventId: string): Promise<void> {
  await db.prepare('DELETE FROM qq_events WHERE event_id = ? AND issue_number IS NULL')
    .bind(eventId).run()
}
