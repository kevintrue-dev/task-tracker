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
import { createApp } from './app.js'
import { seedIfEmpty } from './dev/seed.js'
import { runMigrations } from './migrate.js'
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

describe('GET /api/health', () => {
  it('returns 200 when the database is connected', async () => {
    const response = await request(app).get('/api/health')

    expect(response.status).toBe(200)
    expect(response.body).toEqual({ ok: true, database: 'connected' })
  })

  it('returns 500 when the database is unavailable', async () => {
    const badPool = new pg.Pool({
      connectionString:
        'postgres://tasktracker:tasktracker@127.0.0.1:1/unavailable_test',
      connectionTimeoutMillis: 500,
    })

    try {
      const response = await request(createApp(badPool)).get('/api/health')

      expect(response.status).toBe(500)
      expect(response.body).toEqual({ ok: false, database: 'unavailable' })
    } finally {
      await badPool.end()
    }
  })
})

describe('Basic Auth', () => {
  const credentials = { username: 'kevin', password: 'test basic password' }
  const protectedApp = createApp(testPool, { basicAuth: credentials })

  it.each(['/', '/api/health', '/api/tasks'])(
    'blocks %s without credentials',
    async (url) => {
      const response = await request(protectedApp).get(url)

      expect(response.status).toBe(401)
      expect(response.headers['www-authenticate']).toContain('Basic')
    },
  )

  it('lets the correct credentials through', async () => {
    const response = await request(protectedApp)
      .get('/api/health')
      .auth(credentials.username, credentials.password)

    expect(response.status).toBe(200)
  })
})

describe('requests from other websites', () => {
  const origin = 'https://other-site.example'

  it('does not let another site read responses', async () => {
    const response = await request(app).get('/api/health').set('Origin', origin)

    expect(response.status).toBe(200)
    expect(response.headers).not.toHaveProperty('access-control-allow-origin')
  })

  it('does not give another site permission to send JSON', async () => {
    const response = await request(app)
      .options('/api/tasks')
      .set('Origin', origin)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'content-type')

    expect(response.headers).not.toHaveProperty('access-control-allow-origin')
    expect(response.headers).not.toHaveProperty('access-control-allow-headers')
  })
})

describe('request content type', () => {
  it.each([
    ['form', 'title=Sneaky'],
    ['text/plain', '{"title":"Sneaky"}'],
  ])('rejects %s and saves nothing', async (type, body) => {
    const response = await request(app).post('/api/tasks').type(type).send(body)

    expect(response.status).toBe(415)
    expect(response.body).toEqual({
      error: 'Content-Type must be application/json',
    })

    const { rows } = await testPool.query('SELECT id FROM tasks')
    expect(rows).toEqual([])
  })

  it('accepts JSON with a charset', async () => {
    const response = await request(app)
      .post('/api/tasks')
      .set('Content-Type', 'application/json; charset=utf-8')
      .send('{"title":"Write tests"}')

    expect(response.status).toBe(201)
  })

  it('applies only to the API', async () => {
    const response = await request(app).post('/').type('text/plain').send('hi')

    expect(response.status).toBe(404)
  })
})

describe('API errors', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('returns 400 for broken JSON without logging it', async () => {
    const logError = vi.spyOn(console, 'error').mockImplementation(() => {})

    const response = await request(app)
      .post('/api/tasks')
      .set('Content-Type', 'application/json')
      .send('{"password":"secret')

    expect(response.status).toBe(400)
    expect(response.body).toEqual({ error: 'invalid request' })
    expect(logError).not.toHaveBeenCalled()
  })

  it('returns 413 when the body is too large', async () => {
    const response = await request(app)
      .post('/api/tasks')
      .send({ title: 'a'.repeat(200_000) })

    expect(response.status).toBe(413)
    expect(response.body).toEqual({ error: 'request body is too large' })
  })

  it('logs a server error but hides the details', async () => {
    const logError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const closedPool = new pg.Pool()
    await closedPool.end()

    const response = await request(createApp(closedPool)).get('/api/tasks')

    expect(response.status).toBe(500)
    expect(response.body).toEqual({ error: 'internal server error' })
    expect(logError).toHaveBeenCalledOnce()
  })
})

describe('GET /api/tasks', () => {
  it('returns an empty list when there are no tasks', async () => {
    const response = await request(app).get('/api/tasks')

    expect(response.status).toBe(200)
    expect(response.body).toEqual([])
  })

  it('returns tasks newest first in the API format', async () => {
    const olderId = crypto.randomUUID()
    const newerId = crypto.randomUUID()
    await testPool.query(
      `INSERT INTO tasks (id, title, project_id, due_date, created_at)
       VALUES
         ($1, 'Older task', 'work', '2026-01-15', '2026-01-01T00:00:00Z'),
         ($2, 'Newer task', 'personal', '', '2026-01-02T00:00:00Z')`,
      [olderId, newerId],
    )

    const response = await request(app).get('/api/tasks')

    expect(response.status).toBe(200)
    expect(response.body).toHaveLength(2)
    expect(response.body[0].id).toBe(newerId)
    expect(response.body[1]).toEqual({
      id: olderId,
      title: 'Older task',
      description: '',
      status: 'todo',
      priority: 'medium',
      projectId: 'work',
      dueDate: '2026-01-15',
      tags: [],
      createdAt: '2026-01-01T00:00:00.000Z',
      completedAt: null,
    })
  })
})

describe('POST /api/tasks', () => {
  it('creates a task with a trimmed title and default values', async () => {
    const response = await request(app)
      .post('/api/tasks')
      .send({ title: '  Write tests  ' })

    expect(response.status).toBe(201)
    expect(response.body).toEqual({
      id: expect.any(String),
      title: 'Write tests',
      description: '',
      status: 'todo',
      priority: 'medium',
      projectId: 'personal',
      dueDate: '',
      tags: [],
      createdAt: expect.any(String),
      completedAt: null,
    })

    const { rows } = await testPool.query('SELECT id, title FROM tasks')
    expect(rows).toEqual([{ id: response.body.id, title: 'Write tests' }])
  })

  it.each([
    ['a missing title', { priority: 'low' }, 'title is required'],
    ['a blank title', { title: '   ' }, 'title is required'],
    [
      'an invalid priority',
      { title: 'Write tests', priority: 'urgent' },
      'invalid priority',
    ],
  ])('returns 400 for %s and saves nothing', async (_name, body, error) => {
    const response = await request(app).post('/api/tasks').send(body)

    expect(response.status).toBe(400)
    expect(response.body).toEqual({ error })

    const { rows } = await testPool.query('SELECT id FROM tasks')
    expect(rows).toEqual([])
  })
})

async function createTask(title: string) {
  const response = await request(app)
    .post('/api/tasks')
    .send({ title, priority: 'high', projectId: 'work', tags: ['api'] })

  expect(response.status).toBe(201)
  return response.body
}

describe('PATCH /api/tasks/:id', () => {
  it('changes only the fields that were sent', async () => {
    const task = await createTask('Original title')

    const response = await request(app)
      .patch(`/api/tasks/${task.id}`)
      .send({ title: 'New title' })

    expect(response.status).toBe(200)
    expect(response.body).toEqual({ ...task, title: 'New title' })

    const list = await request(app).get('/api/tasks')
    expect(list.body).toEqual([response.body])
  })

  it('sets completedAt when done and clears it when reopened', async () => {
    const task = await createTask('Finish me')

    const done = await request(app)
      .patch(`/api/tasks/${task.id}`)
      .send({ status: 'done' })

    expect(done.status).toBe(200)
    expect(done.body.status).toBe('done')
    expect(done.body.completedAt).toEqual(expect.any(String))

    const reopened = await request(app)
      .patch(`/api/tasks/${task.id}`)
      .send({ status: 'todo' })

    expect(reopened.status).toBe(200)
    expect(reopened.body.status).toBe('todo')
    expect(reopened.body.completedAt).toBeNull()
  })

  it.each([
    ['status', { status: 'finished' }, 'invalid status'],
    ['priority', { priority: 'urgent' }, 'invalid priority'],
  ])('returns 400 for an invalid %s', async (_name, body, error) => {
    const task = await createTask('Leave me alone')

    const response = await request(app)
      .patch(`/api/tasks/${task.id}`)
      .send(body)

    expect(response.status).toBe(400)
    expect(response.body).toEqual({ error })

    const list = await request(app).get('/api/tasks')
    expect(list.body).toEqual([task])
  })

  it('returns 404 when the task does not exist', async () => {
    const response = await request(app)
      .patch(`/api/tasks/${crypto.randomUUID()}`)
      .send({ title: 'New title' })

    expect(response.status).toBe(404)
    expect(response.body).toEqual({ error: 'task not found' })
  })
})

describe('DELETE /api/tasks/:id', () => {
  it('deletes only the requested task', async () => {
    const taskToDelete = await createTask('Delete me')
    const taskToKeep = await createTask('Keep me')

    const response = await request(app).delete(`/api/tasks/${taskToDelete.id}`)

    expect(response.status).toBe(204)

    const list = await request(app).get('/api/tasks')
    expect(list.body).toEqual([taskToKeep])
  })

  it('returns 404 when the task does not exist', async () => {
    const response = await request(app).delete(
      `/api/tasks/${crypto.randomUUID()}`,
    )

    expect(response.status).toBe(404)
    expect(response.body).toEqual({ error: 'task not found' })
  })
})

describe('seedIfEmpty', () => {
  it('adds the three sample tasks once', async () => {
    await seedIfEmpty(testPool)
    const first = await testPool.query(
      'SELECT id, title FROM tasks ORDER BY id',
    )

    expect(first.rows.map((row) => row.title).sort()).toEqual([
      'Add Express API',
      'Build task tracker UI',
      'Install Docker Desktop',
    ])

    await seedIfEmpty(testPool)
    const second = await testPool.query(
      'SELECT id, title FROM tasks ORDER BY id',
    )

    expect(second.rows).toEqual(first.rows)
  })

  it('adds nothing when a task already exists', async () => {
    const task = await createTask('My own task')

    await seedIfEmpty(testPool)

    const list = await request(app).get('/api/tasks')
    expect(list.body).toEqual([task])
  })
})

describe('invalid task IDs', () => {
  it('returns 400 from PATCH', async () => {
    const response = await request(app)
      .patch('/api/tasks/not-a-uuid')
      .send({ title: 'New title' })

    expect(response.status).toBe(400)
    expect(response.body).toEqual({ error: 'invalid task id' })
  })

  it('returns 400 from DELETE', async () => {
    const response = await request(app).delete('/api/tasks/not-a-uuid')

    expect(response.status).toBe(400)
    expect(response.body).toEqual({ error: 'invalid task id' })
  })
})

describe('missing JSON body', () => {
  it('returns 400 from POST and saves nothing', async () => {
    const response = await request(app).post('/api/tasks')

    expect(response.status).toBe(400)
    expect(response.body).toEqual({ error: 'JSON body is required' })

    const list = await request(app).get('/api/tasks')
    expect(list.body).toEqual([])
  })

  it('returns 400 from PATCH and changes nothing', async () => {
    const task = await createTask('Leave me alone')

    const response = await request(app).patch(`/api/tasks/${task.id}`)

    expect(response.status).toBe(400)
    expect(response.body).toEqual({ error: 'JSON body is required' })

    const list = await request(app).get('/api/tasks')
    expect(list.body).toEqual([task])
  })
})
