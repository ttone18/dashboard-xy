import Link from 'next/link'
import { AUTH_URLS } from '@/configs/urls'

export default function Page() {
  return (
    <div className="flex flex-col gap-3">
      <h1 className="font-medium text-lg">找回密码</h1>
      <p className="text-fg-secondary text-sm">
        密码由管理员管理。如需重置密码，请联系管理员。
      </p>
      <Link
        href={AUTH_URLS.SIGN_IN}
        className="text-accent-main-highlight text-sm"
      >
        返回登录
      </Link>
    </div>
  )
}
