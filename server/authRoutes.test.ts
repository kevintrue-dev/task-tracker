import request from 'supertest'
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import { createApp } from './app.js'
import { runMigrations } from './migrate.js'
import { getDummyHash, hashPassword, verifyPassword } from './password.js'
import {
  createSession,
  deleteExpiredSessions,
  type AuthUser,
} from './session.js'
import { createTestUser } from './test/auth.js'
import { resetDatabase, testPool } from './test/testDb.js'

// The real functions still run, but tests can count or replace calls.
vi.mock('./password.js', { spy: true })
vi.mock('./session.js', { spy: true })

const app = createApp(testPool)

beforeAll(async () => {
  await runMigrations(testPool)
})

beforeEach(async () => {
  vi.clearAllMocks()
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

describe('POST /api/auth/login', () => {
  const password = 'correct horse battery staple'
  let user: AuthUser

  beforeEach(async () => {
    user = await createTestUser('kevin', await hashPassword(password))
  })

  function login(body?: object) {
    return request(app).post('/api/auth/login').send(body)
  }

  it('signs in and sets a protected cookie that works', async () => {
    const response = await login({ username: 'kevin', password })

    expect(response.status).toBe(200)
    expect(response.body).toEqual({ user })

    const [cookie] = response.headers['set-cookie']
    expect(cookie).toMatch(/^session=[A-Za-z0-9_-]{43};/)
    expect(cookie).toContain('Max-Age=604800')
    expect(cookie).toContain('Path=/')
    expect(cookie).toContain('HttpOnly')
    expect(cookie).toContain('Secure')
    expect(cookie).toContain('SameSite=Lax')

    const me = await request(app)
      .get('/api/auth/me')
      .set('Cookie', cookie.split(';')[0])
    expect(me.body).toEqual({ user })
  })

  it('ignores capital letters in the username', async () => {
    const response = await login({ username: 'KEVIN', password })

    expect(response.status).toBe(200)
  })

  it.each([
    ['a wrong password', 'kevin', 'wrong password here'],
    ['an unknown username', 'nobody', password],
    ['a username that breaks the rules', 'k', password],
    ['a username containing NUL', 'kev\u0000in', password],
  ])('gives the same 401 for %s', async (_name, username, typedPassword) => {
    const response = await login({ username, password: typedPassword })

    expect(response.status).toBe(401)
    expect(response.body).toEqual({ error: 'invalid username or password' })
    expect(response.headers).not.toHaveProperty('set-cookie')
  })

  it('checks the dummy hash when the username is unknown', async () => {
    const dummyHash = await getDummyHash()

    await login({ username: 'nobody', password })

    expect(verifyPassword).toHaveBeenCalledOnce()
    expect(verifyPassword).toHaveBeenCalledWith(password, dummyHash)
  })

  it.each([
    ['no body', undefined],
    ['an empty object', {}],
    ['no password', { username: 'kevin' }],
    ['a password that is not text', { username: 'kevin', password: 123 }],
    ['a list', ['kevin', password]],
  ])('returns 400 for %s', async (_name, body) => {
    const response = await login(body)

    expect(response.status).toBe(400)
    expect(response.body).toEqual({
      error: 'username and password are required',
    })
    expect(verifyPassword).not.toHaveBeenCalled()
  })

  it('deletes expired sessions', async () => {
    await createSession(testPool, user.id)
    await testPool.query(
      `UPDATE sessions
       SET created_at = now() - interval '8 days',
           expires_at = now() - interval '1 day'`,
    )

    await login({ username: 'kevin', password })

    const { rows } = await testPool.query('SELECT token_hash FROM sessions')
    expect(rows).toHaveLength(1)
  })

  it('still signs in when cleanup fails', async () => {
    const logError = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(deleteExpiredSessions).mockRejectedValueOnce(new Error('oops'))

    const response = await login({ username: 'kevin', password })

    expect(response.status).toBe(200)
    expect(logError).toHaveBeenCalledOnce()
    logError.mockRestore()
  })
})
