import 'server-only'

import type { Session, User } from 'next-auth'
import type { JWT } from 'next-auth/jwt'
import { isAccessTokenExpiring, mintAccessToken } from './mint-token'

type SessionWithToken = Session & { accessToken?: string; error?: string }

// signIn callback: users already exist in the backend, so there is no bootstrap
// gate — allow any successful credential authorization.
export function handleLocalSignIn(): boolean {
  return true
}

// jwt callback: on fresh sign-in, capture the backend user id and mint the
// access token. On later passes, re-mint near expiry (we hold the signing
// secret, so there is no refresh token to manage).
export async function persistLocalTokensInJwt({
  token,
  user,
}: {
  token: JWT
  user?: (User & { isAdmin?: boolean }) | null
}): Promise<JWT> {
  if (user?.id) {
    const minted = await mintAccessToken(user.id)
    return {
      ...token,
      sub: user.id,
      email: user.email ?? token.email,
      name: user.name ?? token.name,
      isAdmin: user.isAdmin ?? false,
      accessToken: minted.token,
      expiresAt: minted.expiresAt,
      error: undefined,
    }
  }

  if (token.sub && isAccessTokenExpiring(token.expiresAt)) {
    const minted = await mintAccessToken(token.sub)
    return { ...token, accessToken: minted.token, expiresAt: minted.expiresAt }
  }

  return token
}

// session callback: expose the user id/email and the access token under the same
// `accessToken` field readOrySessionFields/isOrySessionAuthenticated already read.
export function projectLocalJwtToSession({
  session,
  token,
}: {
  session: Session
  token: JWT
}): Session {
  const internal = session as SessionWithToken
  if (token.sub) internal.user.id = token.sub
  if (token.email) internal.user.email = token.email
  if (token.name) internal.user.name = token.name
  internal.user.isAdmin = token.isAdmin ?? false
  internal.accessToken = token.accessToken
  internal.error = token.error
  return internal
}
