#!/usr/bin/env node
// Generate a credential entry for the local dashboard login.
//
// Usage:
//   node scripts/make-credential.mjs <email> <backend-user-uuid> <password>
//
// Prints a JSON object to paste into the "users" array of LOCAL_CREDENTIALS_FILE.
// The hashing (scrypt, 64-byte key, hex salt) must match
// src/core/server/auth/local/credential-store.server.ts.

import { randomBytes, scryptSync } from 'node:crypto'

const [, , email, userId, password] = process.argv

if (!email || !userId || !password) {
  console.error(
    'Usage: node scripts/make-credential.mjs <email> <backend-user-uuid> <password>'
  )
  process.exit(1)
}

const salt = randomBytes(16).toString('hex')
const passwordHash = scryptSync(password, Buffer.from(salt, 'hex'), 64).toString(
  'hex'
)

const entry = {
  email: email.trim().toLowerCase(),
  userId,
  salt,
  passwordHash,
}

console.log(JSON.stringify(entry, null, 2))
