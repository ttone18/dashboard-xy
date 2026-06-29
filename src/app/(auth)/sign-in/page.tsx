import { SignInForm } from './sign-in-form'

type PageProps = {
  searchParams: Promise<{ returnTo?: string }>
}

export default async function Page({ searchParams }: PageProps) {
  const { returnTo } = await searchParams
  return <SignInForm returnTo={returnTo} />
}
