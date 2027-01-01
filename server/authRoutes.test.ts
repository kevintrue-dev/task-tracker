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

const app = createApp(testPool, { maxFailedLogins: 1000 })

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

  function login(body?: object, target = app) {
    return request(target).post('/api/auth/login').send(body)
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

  it('blocks an address after too many wrong passwords', async () => {
    const strictApp = createApp(testPool, { maxFailedLogins: 2 })
    const wrong = { username: 'kevin', password: 'wrong password here' }

    expect((await login(wrong, strictApp)).status).toBe(401)
    expect((await login(wrong, strictApp)).status).toBe(401)

    const blocked = await login(wrong, strictApp)
    expect(blocked.status).toBe(429)
    expect(blocked.body).toEqual({
      error: 'too many attempts, try again later',
    })

    // Even the right password has to wait now.
    const correct = await login({ username: 'kevin', password }, strictApp)
    expect(correct.status).toBe(429)
  })

  it('does not count successful logins or incomplete requests', async () => {
    const strictApp = createApp(testPool, { maxFailedLogins: 2 })

    for (let attempt = 0; attempt < 4; attempt++) {
      const success = await login({ username: 'kevin', password }, strictApp)
      expect(success.status).toBe(200)

      const incomplete = await login({}, strictApp)
      expect(incomplete.status).toBe(400)
    }
  })

  it('counts each visitor separately behind a trusted proxy', async () => {
    const proxiedApp = createApp(testPool, {
      maxFailedLogins: 1,
      trustProxyHops: 1,
    })
    const wrong = { username: 'kevin', password: 'wrong password here' }
    const guessFrom = (forwardedFor: string) =>
      login(wrong, proxiedApp).set('X-Forwarded-For', forwardedFor)

    expect((await guessFrom('203.0.113.1')).status).toBe(401)
    expect((await guessFrom('203.0.113.1')).status).toBe(429)
    expect((await guessFrom('203.0.113.2')).status).toBe(401)

    // The proxy adds the real address last, so a fake one in front is ignored.
    const faked = await guessFrom('198.51.100.9, 203.0.113.1')
    expect(faked.status).toBe(429)
  })

  it('ignores claimed addresses when no proxy is trusted', async () => {
    const logError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const directApp = createApp(testPool, { maxFailedLogins: 1 })
    const wrong = { username: 'kevin', password: 'wrong password here' }
    const guessFrom = (forwardedFor: string) =>
      login(wrong, directApp).set('X-Forwarded-For', forwardedFor)

    expect((await guessFrom('203.0.113.1')).status).toBe(401)
    expect((await guessFrom('203.0.113.2')).status).toBe(429)
    logError.mockRestore()
  })
})

describe('POST /api/auth/register', () => {
  const password = 'correct horse battery staple'
  const openApp = createApp(testPool, {
    registrationMode: 'open',
    maxRegistrations: 1000,
  })

  function register(body?: object, target = openApp) {
    return request(target).post('/api/auth/register').send(body)
  }

  it('is closed unless it is opened on purpose', async () => {
    const response = await register({ username: 'kevin', password }, app)

    expect(response.status).toBe(403)
    expect(response.body).toEqual({ error: 'registration is closed' })
  })

  it.each([
    ['no body', undefined, 'username must be'],
    ['a short username', { username: 'k', password }, 'username must be'],
    ['a username that is not text', { username: 7, password }, 'username must'],
    [
      'a short password',
      { username: 'kevin', password: 'too short' },
      'password must be',
    ],
    [
      'a filled-in hidden field',
      { username: 'kevin', password, website: 'spam.example' },
      'registration failed',
    ],
  ])('rejects %s and creates nothing', async (_name, body, error) => {
    const response = await register(body)

    expect(response.status).toBe(400)
    expect(response.body.error).toContain(error)
    expect(hashPassword).not.toHaveBeenCalled()

    const { rows } = await testPool.query('SELECT id FROM users')
    expect(rows).toEqual([])
  })

  it('creates the account and signs the user in', async () => {
    const response = await register({ username: 'Kevin', password })

    expect(response.status).toBe(201)
    expect(response.body).toEqual({
      user: { id: expect.any(String), username: 'kevin' },
    })

    const [cookie] = response.headers['set-cookie']
    const me = await request(openApp)
      .get('/api/auth/me')
      .set('Cookie', cookie.split(';')[0])
    expect(me.body).toEqual(response.body)

    const { rows } = await testPool.query('SELECT password_hash FROM users')
    expect(rows).toHaveLength(1)
    expect(await verifyPassword(password, rows[0].password_hash)).toBe(true)
  })
  it('when a new account is created 3 tasks are created for that account', async () => {
    // Act: Create new account
    const response = await register({ username: 'Kevin', password })
    // Act: Get the cookie for the new account
    const [cookie] = response.headers['set-cookie']
    // Act: Get tasks of the new user
    const tasks = await request(openApp)
      .get('/api/tasks')
      .set('Cookie', cookie.split(';')[0])
    // Expect: length of tasks to be 3
    expect(tasks.body).toHaveLength(3)
  })

  it('accepts the hidden field when it is empty', async () => {
    const response = await register({
      username: 'kevin',
      password,
      website: '',
    })

    expect(response.status).toBe(201)
  })

  it('refuses a username that is already taken', async () => {
    await register({ username: 'kevin', password })

    const response = await register({ username: 'KEVIN', password })

    expect(response.status).toBe(409)
    expect(response.body).toEqual({ error: 'username is taken' })
    expect(response.headers).not.toHaveProperty('set-cookie')
  })

  it('gives a name to only one of two simultaneous requests', async () => {
    const responses = await Promise.all([
      register({ username: 'kevin', password }),
      register({ username: 'kevin', password }),
    ])

    expect(responses.map((r) => r.status).sort()).toEqual([201, 409])
  })

  it('looks closed when every account is used', async () => {
    const smallApp = createApp(testPool, {
      registrationMode: 'open',
      maxAccounts: 1,
    })
    await createTestUser('first')

    const response = await register({ username: 'second', password }, smallApp)

    expect(response.status).toBe(403)
    expect(response.body).toEqual({ error: 'registration is closed' })
  })

  it('never goes over the limit with simultaneous requests', async () => {
    const smallApp = createApp(testPool, {
      registrationMode: 'open',
      maxAccounts: 2,
    })

    const responses = await Promise.all(
      ['one', 'two', 'three', 'four'].map((username) =>
        register({ username, password }, smallApp),
      ),
    )

    expect(responses.map((r) => r.status).sort()).toEqual([201, 201, 403, 403])
    const { rows } = await testPool.query('SELECT id FROM users')
    expect(rows).toHaveLength(2)
  })

  it('saves no user when creating the session fails', async () => {
    const logError = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(createSession).mockRejectedValueOnce(new Error('oops'))

    const response = await register({ username: 'kevin', password })

    expect(response.status).toBe(500)
    expect(logError).toHaveBeenCalledOnce()
    logError.mockRestore()

    const { rows: userRows } = await testPool.query('SELECT id FROM users')
    expect(userRows).toEqual([])
    const { rows: sessionRows } = await testPool.query(
      'SELECT token_hash FROM sessions',
    )
    expect(sessionRows).toEqual([])
    const { rows: taskRows } = await testPool.query('SELECT id FROM tasks')
    expect(taskRows).toEqual([])
  })

  it('saves nothing when creating the sample tasks fails', async () => {
    const logError = vi.spyOn(console, 'error').mockImplementation(() => {})
    // Arrange: make the third sample task fail
    await testPool.query(
      `ALTER TABLE tasks ADD CONSTRAINT refuse_sample
     CHECK (title <> 'Add your first task')`,
    )
    try {
      // Act: register a new user
      const response = await register({ username: 'kevin', password })
      // Assert: status
      expect(response.status).toBe(500)
      // Assert: users, sessions and tasks are all empty
      const { rows: userRows } = await testPool.query('SELECT id FROM users')
      expect(userRows).toEqual([])
      const { rows: sessionRows } = await testPool.query(
        'SELECT token_hash FROM sessions',
      )
      expect(sessionRows).toEqual([])
      const { rows: taskRows } = await testPool.query('SELECT id FROM tasks')
      expect(taskRows).toEqual([])
    } finally {
      await testPool.query('ALTER TABLE tasks DROP CONSTRAINT refuse_sample')
      logError.mockRestore()
    }
  })

  it('deletes expired sessions', async () => {
    const oldUser = await createTestUser('old-user')
    await createSession(testPool, oldUser.id)
    await testPool.query(
      `UPDATE sessions
       SET created_at = now() - interval '8 days',
           expires_at = now() - interval '1 day'`,
    )

    await register({ username: 'kevin', password })

    const { rows } = await testPool.query('SELECT token_hash FROM sessions')
    expect(rows).toHaveLength(1)
  })

  it('counts every attempt, then blocks the address', async () => {
    const strictApp = createApp(testPool, {
      registrationMode: 'open',
      maxRegistrations: 3,
    })
    const account = { username: 'kevin', password }

    expect((await register(account, strictApp)).status).toBe(201)
    expect((await register(account, strictApp)).status).toBe(409)
    expect((await register({}, strictApp)).status).toBe(400)

    const blocked = await register({ username: 'someone', password }, strictApp)
    expect(blocked.status).toBe(429)
    expect(blocked.body).toEqual({
      error: 'too many attempts, try again later',
    })
  })
})
