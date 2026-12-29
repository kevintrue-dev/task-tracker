import express, { type CookieOptions } from 'express'
import type pg from 'pg'
import { rateLimit } from 'express-rate-limit'
import { createRequireAuth, getCurrentUser } from './requireAuth.js'
import type { RegistrationMode } from './config.js'
import { isValidPassword, parseUsername } from './credentials.js'
import { getDummyHash, hashPassword, verifyPassword } from './password.js'
import {
  createSession,
  deleteExpiredSessions,
  deleteSession,
  readSessionToken,
  sessionCookieName,
} from './session.js'
import { createAccount } from './account.js'

// Matches the 7 days in createSession. Cookies measure it in milliseconds.
const sessionLifetime = 7 * 24 * 60 * 60 * 1000

interface AccountRow {
  id: string
  username: string
  password_hash: string
}

export interface AuthRouteOptions {
  secureCookies: boolean
  registrationMode: RegistrationMode
  maxAccounts: number
  maxFailedLogins: number
  maxRegistrations: number
}

export function createAuthRoutes(
  pool: pg.Pool,
  {
    secureCookies,
    registrationMode,
    maxAccounts,
    maxFailedLogins,
    maxRegistrations,
  }: AuthRouteOptions,
): express.Router {
  const router = express.Router()

  const cookieOptions: CookieOptions = {
    httpOnly: true,
    sameSite: 'lax',
    secure: secureCookies,
    path: '/',
  }

  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: maxFailedLogins,
    // Only wrong passwords count, so people sharing an address who sign in
    // correctly don't use up each other's attempts.
    skipSuccessfulRequests: true,
    requestWasSuccessful: (_req, res) => res.statusCode !== 401,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'too many attempts, try again later' },
  })

  // Every attempt counts here, including failed ones.
  const registerLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: maxRegistrations,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'too many attempts, try again later' },
  })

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

  router.post('/register', registerLimiter, async (req, res) => {
    if (registrationMode === 'closed') {
      res.status(403).json({ error: 'registration is closed' })
      return
    }

    const { username: typedUsername, password, website } = req.body ?? {}

    const username = parseUsername(typedUsername)
    if (!username) {
      res.status(400).json({
        error:
          'username must be 3-30 letters, numbers, - or _, starting with a letter or number',
      })
      return
    }
    if (!isValidPassword(password)) {
      res.status(400).json({ error: 'password must be 12-128 characters' })
      return
    }

    // The form hides this field, so only a bot would fill it in.
    if (website !== undefined && website !== '') {
      res.status(400).json({ error: 'registration failed' })
      return
    }

    const passwordHash = await hashPassword(password)
    const result = await createAccount(pool, {
      username,
      passwordHash,
      maxAccounts,
    })

    if (result.status === 'full') {
      res.status(403).json({ error: 'registration is closed' })
      return
    }
    if (result.status === 'taken') {
      res.status(409).json({ error: 'username is taken' })
      return
    }

    await finishSignIn(res, result.token)
    res.status(201).json({ user: result.user })
  })

  router.post('/login', loginLimiter, async (req, res) => {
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
