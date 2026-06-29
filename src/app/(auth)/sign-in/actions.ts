'use server'

import { AuthError } from 'next-auth'
import { signIn } from '@/auth'
import { PROTECTED_URLS } from '@/configs/urls'

export type SignInState = { error?: string }

export async function signInAction(
  _prevState: SignInState,
  formData: FormData
): Promise<SignInState> {
  const email = String(formData.get('email') ?? '').trim()
  const password = String(formData.get('password') ?? '')
  const returnTo = safeReturnTo(String(formData.get('returnTo') ?? ''))

  if (!email || !password) {
    return { error: '请输入邮箱和密码' }
  }

  try {
    await signIn('credentials', { email, password, redirectTo: returnTo })
  } catch (error) {
    // A successful sign-in throws a NEXT_REDIRECT (not an AuthError) which must
    // propagate so the redirect happens.
    if (error instanceof AuthError) {
      return { error: '邮箱或密码错误' }
    }
    throw error
  }

  return {}
}

// Only allow same-site relative paths as the post-login destination.
function safeReturnTo(returnTo: string): string {
  if (returnTo.startsWith('/') && !returnTo.startsWith('//')) {
    return returnTo
  }
  return PROTECTED_URLS.DASHBOARD
}
