import type { Request, RequestHandler } from 'express'
import type pg from 'pg'
import { findSessionUser, readSessionToken, type AuthUser } from './session.js'

// Tells TypeScript that requests can carry a signed-in user.
declare module 'express-serve-static-core' {
  interface Request {
    user?: AuthUser
  }
}

export function createRequireAuth(pool: pg.Pool): RequestHandler {
  return async (req, res, next) => {
    const token = readSessionToken(req.headers.cookie)
    const user = token ? await findSessionUser(pool, token) : undefined

    if (!user) {
      res.status(401).json({ error: 'not authenticated' })
      return
    }

    req.user = user
    next()
  }
}

// Use this in protected routes instead of reading req.user directly.
export function getCurrentUser(req: Request): AuthUser {
  if (!req.user) {
    throw new Error('getCurrentUser was called on a route without requireAuth')
  }
  return req.user
}
