import 'server-only'

// Mints the HMAC-signed JWT the self-hosted backend accepts via its legacy auth
// provider. Runs in the Auth.js jwt callback, which executes in the edge
// middleware runtime — so this uses Web Crypto (crypto.subtle), NOT node:crypto.

const ACCESS_TOKEN_TTL_SECONDS = 60 * 60
const ACCESS_TOKEN_REFRESH_SKEW_SECONDS = 60

const encoder = new TextEncoder()

export type MintedToken = {
  token: string
  expiresAt: number
}

export async function mintAccessToken(userId: string): Promise<MintedToken> {
  const now = Math.floor(Date.now() / 1000)
  const expiresAt = now + ACCESS_TOKEN_TTL_SECONDS

  const header = base64urlJson({ alg: 'HS256', typ: 'JWT' })
  const payload = base64urlJson({ sub: userId, iat: now, exp: expiresAt })
  const signingInput = `${header}.${payload}`

  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(getSecret()),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const signature = await crypto.subtle.sign(
    'HMAC',
    key,
    encoder.encode(signingInput)
  )

  return {
    token: `${signingInput}.${base64url(new Uint8Array(signature))}`,
    expiresAt,
  }
}

export function isAccessTokenExpiring(
  expiresAt: number | null | undefined
): boolean {
  if (!expiresAt) return true
  const now = Math.floor(Date.now() / 1000)
  return now >= expiresAt - ACCESS_TOKEN_REFRESH_SKEW_SECONDS
}

function getSecret(): string {
  const secret = process.env.AUTH_BACKEND_JWT_SECRET
  if (!secret) {
    throw new Error('AUTH_BACKEND_JWT_SECRET is not configured')
  }
  return secret
}

function base64urlJson(value: unknown): string {
  return base64url(encoder.encode(JSON.stringify(value)))
}

function base64url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
