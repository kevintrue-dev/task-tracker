import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from './app.js'
import { runMigrations } from './migrate.js'
import { createSession } from './session.js'
import { createTestUser } from './test/auth.js'
import { resetDatabase, testPool } from './test/testDb.js'

const app = createApp(testPool)

beforeAll(async () => {
  await runMigrations(testPool)
})

beforeEach(async () => {
  await resetDatabase()
})

afterAll(async () => {
  await testPool.end()
})

async function createSessionCookie(): Promise<string> {
  const user = await createTestUser()
  return `session=${await createSession(testPool, user.id)}`
}

describe('GET /api/auth/me', () => {
  it('returns the signed-in user and is never cached', async () => {
    const user = await createTestUser()
    const token = await createSession(testPool, user.id)

    const response = await request(app)
      .get('/api/auth/me')
      .set('Cookie', `session=${token}`)

    expect(response.status).toBe(200)
    expect(response.body).toEqual({ user })
    expect(response.headers['cache-control']).toBe('no-store')
  })

  it('returns 401 when nobody is signed in', async () => {
    const response = await request(app).get('/api/auth/me')

    expect(response.status).toBe(401)
    expect(response.body).toEqual({ error: 'not authenticated' })
  })
})

describe('POST /api/auth/logout', () => {
  it('ends the session and clears the cookie', async () => {
    const cookie = await createSessionCookie()

    const response = await request(app)
      .post('/api/auth/logout')
      .set('Cookie', cookie)

    expect(response.status).toBe(204)
    const [cleared] = response.headers['set-cookie']
    expect(cleared).toMatch(/^session=;/)
    expect(cleared).toContain('Expires=Thu, 01 Jan 1970')
    expect(cleared).toContain('Path=/')
    expect(cleared).toContain('HttpOnly')
    expect(cleared).toContain('Secure')
    expect(cleared).toContain('SameSite=Lax')

    // Sending the old cookie again must not work.
    const me = await request(app).get('/api/auth/me').set('Cookie', cookie)
    expect(me.status).toBe(401)
  })

  it('leaves out Secure when secure cookies are off', async () => {
    const localApp = createApp(testPool, { secureCookies: false })

    const response = await request(localApp)
      .post('/api/auth/logout')
      .set('Cookie', await createSessionCookie())

    expect(response.headers['set-cookie'][0]).not.toContain('Secure')
  })

  it('succeeds with no session, body or Content-Type', async () => {
    const response = await request(app).post('/api/auth/logout')

    expect(response.status).toBe(204)
    expect(response.headers).not.toHaveProperty('set-cookie')
  })

  it('rejects a form and keeps the session', async () => {
    const cookie = await createSessionCookie()

    const response = await request(app)
      .post('/api/auth/logout')
      .set('Cookie', cookie)
      .type('form')
      .send('x=1')
    expect(response.status).toBe(415)

    const me = await request(app).get('/api/auth/me').set('Cookie', cookie)
    expect(me.status).toBe(200)
  })
})
