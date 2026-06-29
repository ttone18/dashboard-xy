import Link from 'next/link'
import { AUTH_URLS } from '@/configs/urls'

export default function Page() {
  return (
    <div className="flex flex-col gap-3">
      <h1 className="font-medium text-lg">注册</h1>
      <p className="text-fg-secondary text-sm">
        账号由管理员统一创建和分配，暂不支持自助注册。如需账号，请联系管理员。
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
