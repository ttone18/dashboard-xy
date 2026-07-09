import NextAuth from 'next-auth'
import Credentials from 'next-auth/providers/credentials'
import {
  handleLocalSignIn,
  persistLocalTokensInJwt,
  projectLocalJwtToSession,
} from '@/core/server/auth/local/authjs-callbacks'

const useSecureCookies = process.env.VERCEL_ENV === 'production'
// Standard Auth.js secure-cookie convention.
const securePrefix = useSecureCookies ? '__Secure-' : ''
// Cookies are scoped by host+path+name, NOT by port. Running two local
// dashboards on different localhost ports makes them share the default
// session cookie and clobber each other. AUTH_COOKIE_PREFIX lets each
// instance use a distinct cookie name. Unset in prod/preview.
const cookiePrefix = process.env.AUTH_COOKIE_PREFIX
  ? `${process.env.AUTH_COOKIE_PREFIX}.`
  : ''

export const { handlers, auth, signIn, signOut } = NextAuth({
  // Keeps Auth.js routes under a dedicated namespace.
  basePath: '/api/auth/oauth',
  secret: process.env.AUTH_SECRET,
  session: { strategy: 'jwt' },
  useSecureCookies,
  cookies: {
    sessionToken: {
      name: `${securePrefix}${cookiePrefix}authjs.session-token`,
      options: {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        secure: useSecureCookies,
      },
    },
  },
  pages: {
    signIn: '/sign-in',
    error: '/sign-in',
  },
  providers: [
    Credentials({
      id: 'credentials',
      name: 'Credentials',
      credentials: {
        email: { label: 'Email', type: 'email' },
        password: { label: 'Password', type: 'password' },
      },
      authorize: async (credentials) => {
        const email =
          typeof credentials?.email === 'string' ? credentials.email : ''
        const password =
          typeof credentials?.password === 'string' ? credentials.password : ''
        if (!email || !password) return null

        // Dynamically imported so its node:fs/node:crypto dependencies are not
        // bundled into the edge middleware runtime that also imports this file.
        const { authorizeCredentials } = await import(
          '@/core/server/auth/local/credential-store.server'
        )
        const result = authorizeCredentials(email, password)
        if (!result) return null

        return {
          id: result.userId,
          email: result.email,
          name: result.name ?? undefined,
          isAdmin: result.isAdmin,
        }
      },
    }),
  ],
  callbacks: {
    signIn: () => handleLocalSignIn(),
    jwt: ({ token, user }) => persistLocalTokensInJwt({ token, user }),
    session: ({ session, token }) =>
      projectLocalJwtToSession({ session, token }),
  },
})
