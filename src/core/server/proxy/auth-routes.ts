import { type NextRequest, NextResponse } from 'next/server'
import { PROTECTED_URLS } from '@/configs/urls'

const AUTH_PATHS = new Set(['/sign-in', '/sign-up', '/forgot-password'])

export function getAuthRouteRedirect(
  request: NextRequest,
  isAuthenticated = false
): NextResponse | null {
  if (!isAuthPath(request.nextUrl.pathname)) return null

  // Already signed in → skip the auth pages and go to the dashboard.
  if (isAuthenticated) {
    return NextResponse.redirect(new URL(PROTECTED_URLS.DASHBOARD, request.url))
  }

  // Unauthenticated users render the local sign-in form (no external redirect).
  return null
}

export function isAuthPath(pathname: string): boolean {
  return AUTH_PATHS.has(normalizeAuthPath(pathname))
}

export function normalizeAuthPath(pathname: string): string {
  if (pathname === '/') return pathname
  return pathname.replace(/\/+$/, '')
}
