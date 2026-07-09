import 'server-only'

import { readFileSync } from 'node:fs'
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'

// Per-user credential store for the local (non-Ory) login. Maps a login email to
// a scrypt password hash and the user's REAL backend UUID, which becomes the
// `sub` of the minted HMAC JWT. Team isolation is enforced by the backend via
// the user's users_teams membership keyed on that UUID.
//
// node:fs / node:crypto are node-only — this module is dynamically imported from
// the Credentials `authorize` (node route handler), never from edge middleware.

const SCRYPT_KEYLEN = 64

const credentialEntrySchema = z.object({
  email: z.email(),
  userId: z.string().min(1),
  salt: z.string().min(1),
  passwordHash: z.string().min(1),
  name: z.string().optional(),
  isAdmin: z.boolean().optional(),
})

const credentialFileSchema = z.object({
  users: z.array(credentialEntrySchema),
})

type CredentialEntry = z.infer<typeof credentialEntrySchema>

export type AuthorizedCredential = {
  userId: string
  email: string
  name: string | null
  isAdmin: boolean
}

let cachedEntries: CredentialEntry[] | null = null

export function authorizeCredentials(
  email: string,
  password: string
): AuthorizedCredential | null {
  const normalizedEmail = normalizeEmail(email)
  const entry = loadEntries().find(
    (candidate) => normalizeEmail(candidate.email) === normalizedEmail
  )

  // Always run scrypt — even when the account is unknown — so response time
  // doesn't leak which emails exist.
  const salt = entry?.salt ?? randomBytes(16).toString('hex')
  const expected = entry
    ? Buffer.from(entry.passwordHash, 'hex')
    : hashPassword(randomBytes(32).toString('hex'), salt)
  const actual = hashPassword(password, salt)

  if (!entry) return null
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    return null
  }

  return {
    userId: entry.userId,
    email: entry.email,
    name: entry.name ?? null,
    isAdmin: entry.isAdmin ?? false,
  }
}

function hashPassword(password: string, salt: string): Buffer {
  return scryptSync(password, Buffer.from(salt, 'hex'), SCRYPT_KEYLEN)
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

function loadEntries(): CredentialEntry[] {
  if (cachedEntries) return cachedEntries

  const path = process.env.LOCAL_CREDENTIALS_FILE
  if (!path) {
    throw new Error('LOCAL_CREDENTIALS_FILE is not configured')
  }

  const parsed = credentialFileSchema.parse(
    JSON.parse(readFileSync(path, 'utf8'))
  )
  cachedEntries = parsed.users
  return cachedEntries
}
