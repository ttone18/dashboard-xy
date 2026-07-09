import 'server-only'

import type { Session } from 'next-auth'
import { cache } from 'react'
import { auth as authjs, signOut as authjsSignOut } from '@/auth'
import { AUTH_URLS } from '@/configs/urls'
import { l, serializeErrorForLog } from '@/core/shared/clients/logger/logger'
import type {
  AuthContext,
  AuthUser,
  ReauthDispatch,
  SignOutOptions,
  SignOutResult,
  UpdateUserInput,
  UpdateUserResult,
} from '../types'
import { readOrySessionFields } from '../ory/authjs-session-boundary'

// Local replacement for ./ory/session. Preserves every exported signature so
// src/core/server/auth/index.ts and its consumers stay unchanged. The session
// carries the minted HMAC access token; there is no external identity provider.

export async function getAuthContext(
  authSession?: Session | null
): Promise<AuthContext | null> {
  return getAuthContextFromOrySession(await readCurrentSession(authSession))
}

export async function getUserProfile(
  authSession?: Session | null
): Promise<AuthUser | null> {
  const session = await readCurrentSession(authSession)
  if (!session?.user?.id) return null
  return userFromSession(session)
}

export async function signOut(
  _options?: SignOutOptions
): Promise<SignOutResult> {
  try {
    await authjsSignOut({ redirect: false })
  } catch (error) {
    l.warn(
      {
        key: 'auth_provider:local_sign_out:error',
        error: serializeErrorForLog(error),
      },
      'failed to clear Auth.js session on sign-out'
    )
  }
  return { redirectTo: AUTH_URLS.SIGN_IN }
}

// Credentials are provisioned out-of-band by the administrator; the dashboard
// cannot change them.
export async function updateUser(
  _input: UpdateUserInput,
  _authSession?: Session | null
): Promise<UpdateUserResult> {
  return { ok: false, code: 'account_credentials_not_changeable' }
}

export async function startReauthForAccountSettings(): Promise<ReauthDispatch> {
  return { to: AUTH_URLS.SIGN_IN }
}

export async function handleCredentialChangeSuccess(
  _authSession?: Session | null
): Promise<void> {
  // No-op: credentials are not changeable from the dashboard.
}

export function getAuthContextFromOrySession(
  session: Session | null | undefined
): AuthContext | null {
  if (!session?.user?.id) return null

  const fields = readOrySessionFields(session)
  if (!fields?.accessToken) return null

  if (fields.error) {
    l.warn(
      {
        key: 'auth_provider:local_session_error',
        user_id: session.user.id,
        context: { error: fields.error },
      },
      `Auth.js session reports error '${fields.error}'; treating as unauthenticated`
    )
    return null
  }

  return {
    user: userFromSession(session),
    accessToken: fields.accessToken,
  } satisfies AuthContext
}

function userFromSession(session: Session): AuthUser {
  return {
    id: session.user.id,
    email: session.user.email ?? null,
    name: session.user.name ?? null,
    avatarUrl: session.user.image ?? null,
    providers: [],
    canChangeEmail: false,
    canChangePassword: false,
    isAdmin: session.user.isAdmin ?? false,
  }
}

function readCurrentSession(
  authSession: Session | null | undefined
): Promise<Session | null> {
  return authSession === undefined
    ? readSession()
    : Promise.resolve(authSession)
}

const readSession = cache(async (): Promise<Session | null> => {
  try {
    return await authjs()
  } catch (error) {
    l.error(
      {
        key: 'auth_provider:local_get_session:error',
        error: serializeErrorForLog(error),
      },
      'Auth.js auth() helper threw while reading session'
    )
    return null
  }
})
