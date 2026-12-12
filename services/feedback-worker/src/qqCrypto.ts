// QQ bot callbacks use Ed25519 with a seed made by repeating the bot secret to 32 bytes.

const PKCS8_ED25519_PREFIX = Uint8Array.from([0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20])

async function importSecretKey(botSecret: string, usages: KeyUsage[]): Promise<CryptoKey> {
  const secretBytes = new TextEncoder().encode(botSecret)
  if (secretBytes.length === 0) throw new Error('empty bot secret')
  const pkcs8 = new Uint8Array(PKCS8_ED25519_PREFIX.length + 32)
  pkcs8.set(PKCS8_ED25519_PREFIX)
  for (let i = 0; i < 32; i += 1) pkcs8[PKCS8_ED25519_PREFIX.length + i] = secretBytes[i % secretBytes.length]!
  return crypto.subtle.importKey('pkcs8', pkcs8, { name: 'Ed25519' }, true, usages)
}

export async function signQqMessage(botSecret: string, message: Uint8Array): Promise<Uint8Array> {
  const key = await importSecretKey(botSecret, ['sign'])
  return new Uint8Array(await crypto.subtle.sign('Ed25519', key, message as BufferSource))
}

export async function verifyQqMessage(botSecret: string, message: Uint8Array, signature: Uint8Array): Promise<boolean> {
  try {
    const { x } = await crypto.subtle.exportKey('jwk', await importSecretKey(botSecret, ['sign']))
    const publicKey = await crypto.subtle.importKey('jwk', { kty: 'OKP', crv: 'Ed25519', x }, { name: 'Ed25519' }, false, ['verify'])
    return await crypto.subtle.verify('Ed25519', publicKey, signature as BufferSource, message as BufferSource)
  } catch {
    return false
  }
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

export function hexToBytes(hex: string): Uint8Array | null {
  if (!/^[0-9a-fA-F]*$/.test(hex) || hex.length % 2 !== 0) return null
  const bytes = new Uint8Array(hex.length / 2)
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  return bytes
}
