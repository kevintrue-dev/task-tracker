import express, { type CookieOptions } from 'express'
import type pg from 'pg'
import { createRequireAuth, getCurrentUser } from './requireAuth.js'
import { parseUsername } from './credentials.js'
import { getDummyHash, verifyPassword } from './password.js'
import {
  createSession,
  deleteExpiredSessions,
  deleteSession,
  readSessionToken,
  sessionCookieName,
} from './session.js'

// Matches the 7 days in createSession. Cookies measure it in milliseconds.
const sessionLifetime = 7 * 24 * 60 * 60 * 1000

interface AccountRow {
  id: string
  username: string
  password_hash: string
}

export interface AuthRouteOptions {
  secureCookies: boolean
}

export function createAuthRoutes(
  pool: pg.Pool,
  { secureCookies }: AuthRouteOptions,
): express.Router {
  const router = express.Router()

  const cookieOptions: CookieOptions = {
    httpOnly: true,
    sameSite: 'lax',
    secure: secureCookies,
    path: '/',
  }

  async function finishSignIn(
    res: express.Response,
    token: string,
  ): Promise<void> {
    res.cookie(sessionCookieName, token, {
      ...cookieOptions,
      maxAge: sessionLifetime,
    })

    // Cleanup is only housekeeping, so a failure must not block signing in.
    try {
      await deleteExpiredSessions(pool)
    } catch (error) {
      console.error(
        'Could not delete expired sessions:',
        error instanceof Error ? error.message : error,
      )
    }
  }

  // Browsers must not keep copies of responses about who is signed in.
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store')
    next()
  })

  router.get('/me', createRequireAuth(pool), (req, res) => {
    res.json({ user: getCurrentUser(req) })
  })

  router.post('/login', async (req, res) => {
    const { username: typedUsername, password } = req.body ?? {}

    if (typeof typedUsername !== 'string' || typeof password !== 'string') {
      res.status(400).json({ error: 'username and password are required' })
      return
    }

    // Every login waits for this, so known and unknown names cost the same.
    const dummyHash = await getDummyHash()

    const username = parseUsername(typedUsername)
    let account: AccountRow | undefined
    if (username) {
      const { rows } = await pool.query<AccountRow>(
        'SELECT id, username, password_hash FROM users WHERE username = $1',
        [username],
      )
      account = rows[0]
    }

    const passwordMatches = await verifyPassword(
      password,
      account?.password_hash ?? dummyHash,
    )

    if (!account || !passwordMatches) {
      res.status(401).json({ error: 'invalid username or password' })
      return
    }

    const token = await createSession(pool, account.id)
    await finishSignIn(res, token)
    res.json({ user: { id: account.id, username: account.username } })
  })

  router.post('/logout', async (req, res) => {
    const token = readSessionToken(req.headers.cookie)

    if (token) {
      await deleteSession(pool, token)
      res.clearCookie(sessionCookieName, cookieOptions)
    }

    res.status(204).end()
  })

  return router
}
