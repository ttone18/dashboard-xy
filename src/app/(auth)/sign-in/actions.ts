'use server'

import { AuthError } from 'next-auth'
import { signIn } from '@/auth'
import { PROTECTED_URLS } from '@/configs/urls'

export type SignInState = { error?: string; redirectTo?: string }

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
    // redirect: false — authenticate only, then let the client navigate. A
    // server-side redirect here builds an absolute AUTH_URL that Next's Server
    // Action handler treats as cross-origin (the server perceives its own host
    // as localhost), which surfaces as "unexpected response" on first submit.
    await signIn('credentials', { email, password, redirect: false })
  } catch (error) {
    if (error instanceof AuthError) {
      return { error: '邮箱或密码错误' }
    }
    throw error
  }

  return { redirectTo: returnTo }
}

// Only allow same-site relative paths as the post-login destination.
function safeReturnTo(returnTo: string): string {
  if (returnTo.startsWith('/') && !returnTo.startsWith('//')) {
    return returnTo
  }
  return PROTECTED_URLS.DASHBOARD
}
