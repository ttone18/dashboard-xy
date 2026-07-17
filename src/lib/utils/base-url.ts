import type { NextRequest } from 'next/server'

// Under `next start` (self-hosted, no proxy) request.url / nextUrl.origin
// resolve to the server's own bind (localhost:PORT) and ignore the Host header,
// which breaks absolute redirects. Prefer the configured AUTH_URL when set.
export function getBaseUrl(request: NextRequest): string {
  const authUrl = process.env.AUTH_URL?.trim()
  if (authUrl) return authUrl.replace(/\/$/, '')
  return request.nextUrl.origin
}
