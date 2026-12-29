import express, { type CookieOptions } from 'express'
import type pg from 'pg'
import { createRequireAuth, getCurrentUser } from './requireAuth.js'
import {
  deleteSession,
  readSessionToken,
  sessionCookieName,
} from './session.js'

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

  // Browsers must not keep copies of responses about who is signed in.
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store')
    next()
  })

  router.get('/me', createRequireAuth(pool), (req, res) => {
    res.json({ user: getCurrentUser(req) })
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
