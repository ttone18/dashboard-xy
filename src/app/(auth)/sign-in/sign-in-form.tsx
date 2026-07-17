'use client'

import { useActionState, useEffect } from 'react'
import { Alert, AlertDescription } from '@/ui/primitives/alert'
import { Button } from '@/ui/primitives/button'
import { Input } from '@/ui/primitives/input'
import { Label } from '@/ui/primitives/label'
import { type SignInState, signInAction } from './actions'

const initialState: SignInState = {}

export function SignInForm({ returnTo }: { returnTo?: string }) {
  const [state, formAction, pending] = useActionState(
    signInAction,
    initialState
  )

  // Hard-navigate on success so the destination is resolved against the
  // browser origin, sidestepping the Server Action cross-origin redirect issue.
  useEffect(() => {
    if (state.redirectTo) {
      window.location.href = state.redirectTo
    }
  }, [state.redirectTo])

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h1 className="font-medium text-lg">登录</h1>
        <p className="text-fg-secondary text-sm">使用管理员分配的账号登录</p>
      </div>

      {state.error && (
        <Alert variant="error">
          <AlertDescription>{state.error}</AlertDescription>
        </Alert>
      )}

      <input type="hidden" name="returnTo" value={returnTo ?? ''} />

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="email">邮箱</Label>
        <Input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          required
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="password">密码</Label>
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
        />
      </div>

      <Button
        type="submit"
        className="mt-1"
        loading={pending ? '登录中…' : undefined}
      >
        登录
      </Button>
    </form>
  )
}
