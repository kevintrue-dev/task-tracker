import express, { type Request } from 'express'
import pg from 'pg'
import request from 'supertest'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import { apiErrorHandler } from './http.js'
import { runMigrations } from './migrate.js'
import { createRequireAuth, getCurrentUser } from './requireAuth.js'
import { createSession } from './session.js'
import { createTestUser } from './test/auth.js'
import { resetDatabase, testPool } from './test/testDb.js'

const unknownToken = 'A'.repeat(43)

function createProtectedApp(pool: pg.Pool) {
  const app = express()
  app.get('/api/who', createRequireAuth(pool), (req, res) => {
    res.json(getCurrentUser(req))
  })
  app.use('/api', apiErrorHandler)
  return app
}

const app = createProtectedApp(testPool)

beforeAll(async () => {
  await runMigrations(testPool)
})

beforeEach(async () => {
  await resetDatabase()
})

afterEach(() => {
  vi.restoreAllMocks()
})

afterAll(async () => {
  await testPool.end()
})

describe('requireAuth', () => {
  it('attaches the user who owns the session', async () => {
    const user = await createTestUser()
    const token = await createSession(testPool, user.id)

    const response = await request(app)
      .get('/api/who')
      .set('Cookie', `theme=dark; session=${token}`)

    expect(response.status).toBe(200)
    expect(response.body).toEqual(user)
  })

  it('rejects a request with no cookie, without a browser popup', async () => {
    const response = await request(app).get('/api/who')

    expect(response.status).toBe(401)
    expect(response.body).toEqual({ error: 'not authenticated' })
    expect(response.headers).not.toHaveProperty('www-authenticate')
  })

  it.each([
    ['only other cookies', 'theme=dark'],
    ['a malformed token', 'session=short'],
    ['an unknown token', `session=${unknownToken}`],
  ])('rejects %s', async (_name, cookie) => {
    const response = await request(app).get('/api/who').set('Cookie', cookie)

    expect(response.status).toBe(401)
    expect(response.body).toEqual({ error: 'not authenticated' })
  })

  it('rejects an expired session', async () => {
    const user = await createTestUser()
    const token = await createSession(testPool, user.id)
    await testPool.query(
      `UPDATE sessions
       SET created_at = now() - interval '8 days',
           expires_at = now() - interval '1 day'`,
    )

    const response = await request(app)
      .get('/api/who')
      .set('Cookie', `session=${token}`)

    expect(response.status).toBe(401)
  })

  it('returns 500, not 401, when the database fails', async () => {
    const logError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const closedPool = new pg.Pool()
    await closedPool.end()
    const brokenApp = createProtectedApp(closedPool)

    const wellFormed = await request(brokenApp)
      .get('/api/who')
      .set('Cookie', `session=${unknownToken}`)
    expect(wellFormed.status).toBe(500)
    expect(logError).toHaveBeenCalledOnce()

    // A malformed token never reaches the database, so it still gets 401.
    const malformed = await request(brokenApp)
      .get('/api/who')
      .set('Cookie', 'session=short')
    expect(malformed.status).toBe(401)
  })
})

describe('getCurrentUser', () => {
  it('throws when requireAuth did not run', () => {
    expect(() => getCurrentUser({} as Request)).toThrow('without requireAuth')
  })
})
