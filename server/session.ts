import { createHash, randomBytes } from 'node:crypto'
import type pg from 'pg'
import { parseCookie } from 'cookie'

// Anything that can run a query: the pool, or one client in a transaction.
type Database = Pick<pg.Pool, 'query'>

export interface AuthUser {
  id: string
  username: string
}

export const sessionCookieName = 'session'
const tokenPattern = /^[A-Za-z0-9_-]{43}$/

export function readSessionToken(
  cookieHeader: string | undefined,
): string | undefined {
  const token = parseCookie(cookieHeader ?? '')[sessionCookieName]
  return token !== undefined && tokenPattern.test(token) ? token : undefined
}

function hashToken(token: string): Buffer {
  return createHash('sha256').update(token).digest()
}

// Returns the token for the cookie. Only its hash is stored.
export async function createSession(
  db: Database,
  userId: string,
): Promise<string> {
  const token = randomBytes(32).toString('base64url')

  await db.query(
    `INSERT INTO sessions (token_hash, user_id, expires_at)
     VALUES ($1, $2, now() + interval '7 days')`,
    [hashToken(token), userId],
  )

  return token
}

export async function findSessionUser(
  db: Database,
  token: string,
): Promise<AuthUser | undefined> {
  const { rows } = await db.query<AuthUser>(
    `SELECT users.id, users.username
     FROM sessions
     JOIN users ON users.id = sessions.user_id
     WHERE sessions.token_hash = $1 AND sessions.expires_at > now()`,
    [hashToken(token)],
  )

  return rows[0]
}

export async function deleteSession(
  db: Database,
  token: string,
): Promise<void> {
  await db.query('DELETE FROM sessions WHERE token_hash = $1', [
    hashToken(token),
  ])
}

// Expired sessions already don't work. This only stops them piling up.
export async function deleteExpiredSessions(db: Database): Promise<void> {
  await db.query('DELETE FROM sessions WHERE expires_at <= now()')
}
