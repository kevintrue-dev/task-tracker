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
import { runMigrations } from './migrate.js'
import { createSignedInAgent } from './test/auth.js'
import { resetDatabase, testPool } from './test/testDb.js'

const app = createApp(testPool)
let api: Awaited<ReturnType<typeof createSignedInAgent>>

beforeAll(async () => {
  await runMigrations(testPool)
})

beforeEach(async () => {
  await resetDatabase()
  api = await createSignedInAgent(app)
})

afterAll(async () => {
  await testPool.end()
})

describe('GET /api/health', () => {
  it('returns 200 when the database is connected', async () => {
    const response = await api.get('/api/health')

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
    const response = await api.get('/api/health').set('Origin', origin)

    expect(response.status).toBe(200)
    expect(response.headers).not.toHaveProperty('access-control-allow-origin')
  })

  it('does not give another site permission to send JSON', async () => {
    const response = await api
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
    const response = await api.post('/api/tasks').type(type).send(body)

    expect(response.status).toBe(415)
    expect(response.body).toEqual({
      error: 'Content-Type must be application/json',
    })

    const { rows } = await testPool.query('SELECT id FROM tasks')
    expect(rows).toEqual([])
  })

  it('accepts JSON with a charset', async () => {
    const response = await api
      .post('/api/tasks')
      .set('Content-Type', 'application/json; charset=utf-8')
      .send('{"title":"Write tests"}')

    expect(response.status).toBe(201)
  })

  it('applies only to the API', async () => {
    const response = await api.post('/').type('text/plain').send('hi')

    expect(response.status).toBe(404)
  })
})

describe('API errors', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('returns 400 for broken JSON without logging it', async () => {
    const logError = vi.spyOn(console, 'error').mockImplementation(() => {})

    const response = await api
      .post('/api/tasks')
      .set('Content-Type', 'application/json')
      .send('{"password":"secret')

    expect(response.status).toBe(400)
    expect(response.body).toEqual({ error: 'invalid request' })
    expect(logError).not.toHaveBeenCalled()
  })

  it('returns 413 when the body is too large', async () => {
    const response = await api
      .post('/api/tasks')
      .send({ title: 'a'.repeat(200_000) })

    expect(response.status).toBe(413)
    expect(response.body).toEqual({ error: 'request body is too large' })
  })

  it('logs a server error but hides the details', async () => {
    const logError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const closedPool = new pg.Pool()
    await closedPool.end()

    const response = await request(createApp(closedPool))
      .get('/api/tasks')
      .set('Cookie', `session=${'A'.repeat(43)}`)

    expect(response.status).toBe(500)
    expect(response.body).toEqual({ error: 'internal server error' })
    expect(logError).toHaveBeenCalledOnce()
  })
})

describe('unknown API addresses', () => {
  it.each([
    ['get', '/api/nope'],
    ['post', '/api/nope'],
    ['get', '/api/auth/nope'],
  ] as const)('answers %s %s with a JSON 404', async (method, url) => {
    const response = await request(app)[method](url)

    expect(response.status).toBe(404)
    expect(response.body).toEqual({ error: 'not found' })
  })
})

describe('signing in for tasks', () => {
  const taskUrl = '/api/tasks/00000000-0000-4000-8000-000000000000'

  it.each([
    ['get', '/api/tasks'],
    ['post', '/api/tasks'],
    ['patch', taskUrl],
    ['delete', taskUrl],
  ] as const)('blocks %s %s without a session', async (method, url) => {
    const response = await request(app)[method](url)

    expect(response.status).toBe(401)
    expect(response.body).toEqual({ error: 'not authenticated' })
  })

  it('still needs a session after Basic Auth', async () => {
    const basicAuth = { username: 'kevin', password: 'test basic password' }

    const response = await request(createApp(testPool, { basicAuth }))
      .get('/api/tasks')
      .auth(basicAuth.username, basicAuth.password)

    expect(response.status).toBe(401)
    expect(response.body).toEqual({ error: 'not authenticated' })
    expect(response.headers).not.toHaveProperty('www-authenticate')
  })

  it('works from registration to logout', async () => {
    const openApp = createApp(testPool, { registrationMode: 'open' })
    const registered = await request(openApp)
      .post('/api/auth/register')
      .send({ username: 'new-user', password: 'correct horse battery staple' })
    const cookie = registered.headers['set-cookie'][0].split(';')[0]

    const created = await request(openApp)
      .post('/api/tasks')
      .set('Cookie', cookie)
      .send({ title: 'My first task' })
    expect(created.status).toBe(201)

    const list = await request(openApp).get('/api/tasks').set('Cookie', cookie)
    expect(list.body).toContainEqual(created.body)
    expect(list.body).toHaveLength(4)

    await request(openApp).post('/api/auth/logout').set('Cookie', cookie)

    const after = await request(openApp).get('/api/tasks').set('Cookie', cookie)
    expect(after.status).toBe(401)
  })
})

describe('GET /api/tasks', () => {
  it('returns an empty list when there are no tasks', async () => {
    const response = await api.get('/api/tasks')

    expect(response.status).toBe(200)
    expect(response.body).toEqual([])
  })

  it('returns tasks newest first in the API format', async () => {
    const me = await api.get('/api/auth/me')
    // me.body is { user: { id: '...', username: 'kevin' } }
    const olderId = crypto.randomUUID()
    const newerId = crypto.randomUUID()
    await testPool.query(
      `INSERT INTO tasks (id, title, project_id, due_date, created_at,user_id)
       VALUES
         ($1, 'Older task', 'work', '2026-01-15', '2026-01-01T00:00:00Z',$3),
         ($2, 'Newer task', 'personal', '', '2026-01-02T00:00:00Z',$3)`,
      [olderId, newerId, me.body.user.id],
    )

    const response = await api.get('/api/tasks')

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

  it('returns only the tasks of the signed-in user', async () => {
    // Arrange: A creates tasks 1 and 2
    await api.post('/api/tasks').send({ title: 'Task 1' }) // A creates a task
    await api.post('/api/tasks').send({ title: 'Task 2' }) // A creates a task
    // Arrange: sign in user B
    const userB = await createSignedInAgent(app, 'userb')
    // Arrange: B creates task 3, and we keep the response
    const task = await userB.post('/api/tasks').send({ title: 'Task 3' }) // B creates a task
    // Act: B asks for the list
    const response = await userB.get('/api/tasks')
    // Assert: status 200, and the list is exactly task 3
    expect(response.status).toBe(200)
    expect(response.body).toEqual([task.body])
  })
})

describe('POST /api/tasks', () => {
  it('creates a task with a trimmed title and default values', async () => {
    const response = await api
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
    [
      'a title that is too long',
      { title: 'a'.repeat(201) },
      'Title must be 1 to 200 characters.',
    ],
    [
      'a description that is too long',
      { title: 'a', description: 'a'.repeat(2001) },
      'Description must be 2000 characters or fewer.',
    ],
    ['a blank project ID', { title: 'a', projectId: '' }, 'invalid project'],
    [
      'a due date that isnt real',
      { title: 'a', dueDate: '2026-02-30' },
      'invalid due date',
    ],
    [
      'a tag that is too long',
      { title: 'a', tags: ['a'.repeat(31)] },
      'invalid tags',
    ],
  ])('returns 400 for %s and saves nothing', async (_name, body, error) => {
    const response = await api.post('/api/tasks').send(body)

    expect(response.status).toBe(400)
    expect(response.body).toEqual({ error })

    const { rows } = await testPool.query('SELECT id FROM tasks')
    expect(rows).toEqual([])
  })
  it('ignores a user_id sent in the request body', async () => {
    // Arrange: get A's ID
    const userA = await api.get('/api/auth/me')
    // Arrange: sign in as B
    const userB = await createSignedInAgent(app, 'userb')
    // Act: B creates a task with A's ID as user_id
    const newTask = await userB.post('/api/tasks').send({
      title: 'Not Owner',
      user_id: userA.body.user.id,
    })
    // Assert: the POST worked (201)
    expect(newTask.status).toEqual(201)
    // Assert: B's list is exactly the new task
    const bTasks = await userB.get('/api/tasks')
    expect(bTasks.body).toEqual([newTask.body])
    // Assert: A's list is empty
    const aTasks = await api.get('/api/tasks')
    expect(aTasks.body).toHaveLength(0)
  })
  it('returns 409 when the user already has 200 tasks', async () => {
    // Arrange: get A's ID
    const userA = await api.get('/api/auth/me')
    // Arrange: Create 200 tasks for userA
    await addTasks(userA.body.user.id, 200)
    // Act: Add 1 more task for user A
    const response = await api.post('/api/tasks').send({ title: '201st Task' })
    // Act: Get list of user As tasks
    const tasks = await api.get('/api/tasks')
    // Assert: status returns status 409
    expect(response.status).toBe(409)
    // Assert: the message tells the user what to do
    expect(response.body).toEqual({
      error:
        'You have reached the maximum of 200 tasks. Delete a task, then try again.',
    })
    // Assert: task list remains at 200
    expect(tasks.body).toHaveLength(200)
    await expectCleanConnections()
  })
  it('returns 201 when the user B has 0 tasks and User A has 200 tasks and User B adds a task', async () => {
    // Arrange: get A's ID
    const userA = await api.get('/api/auth/me')
    // Arrange: Create 200 tasks for userA
    await addTasks(userA.body.user.id, 200)
    // Arrange: Create user B
    const userB = await createSignedInAgent(app, 'userb')
    // Act: B creates a task
    const newTask = await userB.post('/api/tasks').send({
      title: 'New Task',
    })
    // Act: Get User Bs tasks
    const tasks = await userB.get('/api/tasks')
    // Assert User B status gets status of 201 'Created'
    expect(newTask.status).toBe(201)
    // Assert: User B has one task
    expect(tasks.body).toHaveLength(1)
  })
  it('adds only one task when two requests race for the last place', async () => {
    // Arrange: get A's ID
    const userA = await api.get('/api/auth/me')
    // Arrange: Create 199 tasks for userA
    await addTasks(userA.body.user.id, 199)

    // Act: Add 2 tasks for user A at same time
    const [first, second] = await runTogether(() =>
      Promise.all([
        api.post('/api/tasks').send({ title: 'First' }),
        api.post('/api/tasks').send({ title: 'Second' }),
      ]),
    )

    // Act: Get list of user As tasks
    const tasks = await api.get('/api/tasks')
    // Assert: first request succeeds and second fails, we wort by the status
    //because we have no idea of knowing with one succeeds first
    expect([first.status, second.status].sort()).toEqual([201, 409])

    // Assert: task list has only 200 not 201
    expect(tasks.body).toHaveLength(200)
  })

  it('cleans up when saving fails', async () => {
    //Arrnge: setup variable for badTitle
    const badTitle = 'bad\u0000title'
    // Act: POST a task with postgres invalid title
    const response = await api.post('/api/tasks').send({ title: badTitle })
    // Act: Get list of tasks
    const tasks = await api.get('/api/tasks')

    // Assert response returns status 500
    expect(response.status).toBe(500)

    // Assert: task list remains empty
    expect(tasks.body).toHaveLength(0)

    await expectCleanConnections()
  })
})
// Checks that every connection was returned with no transaction left open.
async function expectCleanConnections() {
  const { rows } = await testPool.query(
    `SELECT count(*)::int AS open FROM pg_stat_activity
     WHERE datname = current_database() AND xact_start < query_start`,
  )
  expect(rows[0].open).toBe(0)
  expect(testPool.idleCount).toBe(testPool.totalCount)
}
async function createTask(title: string) {
  const response = await api
    .post('/api/tasks')
    .send({ title, priority: 'high', projectId: 'work', tags: ['api'] })

  expect(response.status).toBe(201)
  return response.body
}
async function addTasks(userId: string, count: number) {
  await testPool.query(
    `INSERT INTO tasks (id, title, user_id)
     SELECT gen_random_uuid(), 'Task ' || n, $1
     FROM generate_series(1, $2::int) AS n`,
    [userId, count],
  )
}
// Makes two requests overlap by blocking inserts until both are waiting.
async function runTogether<T>(start: () => Promise<T>): Promise<T> {
  const gate = await testPool.connect()
  let result: Promise<T>
  try {
    await gate.query('BEGIN')
    await gate.query('LOCK TABLE tasks IN SHARE ROW EXCLUSIVE MODE')
    result = start()
    await vi.waitFor(async () => {
      const { rows } = await testPool.query(
        `SELECT count(*)::int AS waiting FROM pg_stat_activity
         WHERE datname = current_database() AND wait_event_type = 'Lock'`,
      )
      expect(rows[0].waiting).toBe(2)
    })
  } finally {
    await gate.query('ROLLBACK')
    gate.release()
  }
  return result
}
describe('PATCH /api/tasks/:id', () => {
  it('changes only the fields that were sent', async () => {
    const task = await createTask('Original title')

    const response = await api
      .patch(`/api/tasks/${task.id}`)
      .send({ title: 'New title' })

    expect(response.status).toBe(200)
    expect(response.body).toEqual({ ...task, title: 'New title' })

    const list = await api.get('/api/tasks')
    expect(list.body).toEqual([response.body])
  })

  it('sets completedAt when done and clears it when reopened', async () => {
    const task = await createTask('Finish me')

    const done = await api
      .patch(`/api/tasks/${task.id}`)
      .send({ status: 'done' })

    expect(done.status).toBe(200)
    expect(done.body.status).toBe('done')
    expect(done.body.completedAt).toEqual(expect.any(String))

    const reopened = await api
      .patch(`/api/tasks/${task.id}`)
      .send({ status: 'todo' })

    expect(reopened.status).toBe(200)
    expect(reopened.body.status).toBe('todo')
    expect(reopened.body.completedAt).toBeNull()
  })

  it.each([
    ['status', { status: 'finished' }, 'invalid status'],
    ['priority', { priority: 'urgent' }, 'invalid priority'],
    ['titleNumber', { title: 1 }, 'Title must be 1 to 200 characters.'],
    ['titleNull', { title: null }, 'Title must be 1 to 200 characters.'],
    [
      'titleOnlyspaces',
      { title: '    ' },
      'Title must be 1 to 200 characters.',
    ],
    [
      'title201',
      { title: 'a'.repeat(201) },
      'Title must be 1 to 200 characters.',
    ],
    [
      'descriptionNumber',
      { description: 1 },
      'Description must be 2000 characters or fewer.',
    ],
    [
      'descriptionNull',
      { description: null },
      'Description must be 2000 characters or fewer.',
    ],
    [
      'description2001',
      { description: 'a'.repeat(2001) },
      'Description must be 2000 characters or fewer.',
    ],
    ['projectIdNumber', { projectId: 1 }, 'invalid project'],
    ['projectIdNull', { projectId: null }, 'invalid project'],
    ['projectIdOnlySpaces', { projectId: '  ' }, 'invalid project'],
    ['projectId51', { projectId: 'w' + ' '.repeat(50) }, 'invalid project'],
    ['dueDateNumber', { dueDate: 1 }, 'invalid due date'],
    ['dueDateNull', { dueDate: null }, 'invalid due date'],
    ['dueDateWrongShape', { dueDate: '12/31/2026' }, 'invalid due date'],
    ['dueDateInvalidDate1', { dueDate: '2026-02-30' }, 'invalid due date'],
    ['dueDateInvalidDate2', { dueDate: '2026-02-99' }, 'invalid due date'],
    ['dueDateInvalidBlank', { dueDate: ' ' }, 'invalid due date'],
    ['tagsContainsNullTag', { tags: ['work', null] }, 'invalid tags'],
    ['tagsSingleString', { tags: 'work' }, 'invalid tags'],
    ['tagsNumberInList', { tags: ['work', 1] }, 'invalid tags'],
    ['tagsToMany', { tags: Array(11).fill('a') }, 'invalid tags'],
    ['tagsSpaceTag', { tags: [' '] }, 'invalid tags'],
    ['tagsOversizedTag', { tags: ['a'.repeat(31)] }, 'invalid tags'],
  ])('returns 400 for an invalid %s', async (_name, body, error) => {
    const task = await createTask('Leave me alone')

    const response = await api.patch(`/api/tasks/${task.id}`).send(body)

    expect(response.status).toBe(400)
    expect(response.body).toEqual({ error })

    const list = await api.get('/api/tasks')
    expect(list.body).toEqual([task])
  })

  it('returns 404 when the task does not exist', async () => {
    const response = await api
      .patch(`/api/tasks/${crypto.randomUUID()}`)
      .send({ title: 'New title' })

    expect(response.status).toBe(404)
    expect(response.body).toEqual({ error: 'task not found' })
  })
  it('user B cannot modify as task created by userA', async () => {
    //Arrange: create a task for logged in use

    const taskToBeModified = await createTask('Task to Change')

    //Arrange: Create a second user
    const userB = await createSignedInAgent(app, 'userb')

    //Act: User B attempts to modified User A's task
    const response = await userB
      .patch(`/api/tasks/${taskToBeModified.id}`)
      .send({ title: 'New title' })
    //Retrieve the task for A after attempt to modify
    const tasks = await api.get('/api/tasks')

    //Assert: User be gets 404 error
    expect(response.status).toBe(404)
    expect(response.body).toEqual({ error: 'task not found' })
    //Assert: Orginal task is unchanged
    expect(tasks.body[0]).toEqual(taskToBeModified)
  })
  it('user cannot modify user_id, id, created_at', async () => {
    //Arrange: create a task for logged in use
    const taskToBeModified = await createTask('Task to Change')

    //Arrange: Create a second user and get the user object
    const userBagent = await createSignedInAgent(app, 'userb')
    const userB = await userBagent.get('/api/auth/me')
    //Arrange: create fakeid
    const newTitle = 'New Title'
    const fakeId = crypto.randomUUID()
    const newDate = '2026-01-01T00:00:00Z'
    //Arrange:
    //Act: User  attempts to modified user_id, id and created at fields of the existing task
    const response = await api.patch(`/api/tasks/${taskToBeModified.id}`).send({
      title: newTitle,
      id: fakeId,
      user_id: userB.body.user.id,
      created_at: newDate,
      createdAt: newDate,
    })
    //Act: Retrieve the tasks for A after modifications
    const aTasks = await api.get('/api/tasks')
    const bTasks = await userBagent.get('/api/tasks')
    //Assert: Only task title has been changed
    expect(aTasks.body[0]).toEqual({ ...taskToBeModified, title: newTitle })
    //Asset: User B tasks have not been augments
    expect(bTasks.body).toHaveLength(0)
    //Assert: User be gets no error
    expect(response.status).toBe(200)
  })
  it('returns 200 when the task title is within 200 characters after trim', async () => {
    //Arrange: create new task with normal title
    const task = await createTask('Normal Title')
    const longTitle = ' ' + 'N'.repeat(200) + ' '
    //Act: try and change tilte to 200+ characters
    const response = await api
      .patch(`/api/tasks/${task.id}`)
      .send({ title: longTitle })

    //Assert: There will will be successful update
    expect(response.status).toBe(200)
    //Assert: updated title equals the trimmed version
    expect(response.body.title).toBe(longTitle.trim())
  })
  it('accepts a real due date', async () => {
    //Arrange: create new task
    const task = await createTask('Normal Title')
    const dueDate = '2026-12-31'
    //Act: try and change the due date to a valid date
    const response = await api
      .patch(`/api/tasks/${task.id}`)
      .send({ dueDate: dueDate })

    //Assert: There will will be successful update
    expect(response.status).toBe(200)
    //Aseert: The due date of the task has been changed
    expect(response.body.dueDate).toBe(dueDate)
  })

  it('clears a due date', async () => {
    //Arrange: create new task
    const task = await createTask('Normal Title')
    const dueDate = '2026-12-31'
    //Arrange: set the due date to a valid date
    await api.patch(`/api/tasks/${task.id}`).send({ dueDate: dueDate })
    //Act: set the due date to blank
    const response = await api
      .patch(`/api/tasks/${task.id}`)
      .send({ dueDate: '' })
    //Assert: There will will be successful update
    expect(response.status).toBe(200)
    expect(response.body.dueDate).toBe('')
  })

  it('accepts values at their limits', async () => {
    //Arrange: create new task
    const task = await createTask('Normal Title')
    //Arrange build variables for updates
    const description = 'a'.repeat(2000)
    const projectId = 'a'.repeat(50)
    const tags = Array(10).fill('a'.repeat(30))

    //Act: set the correspodning field to the new values, varaible have same names
    //as the keys so key are not needed - Object shorthand
    const response = await api
      .patch(`/api/tasks/${task.id}`)
      .send({ description, projectId, tags })
    //Assert api was successful
    expect(response.status).toBe(200)

    //Assert: There will will be successful update
    expect(response.body.description).toBe(description)
    expect(response.body.projectId).toBe(projectId)
    expect(response.body.tags).toEqual(tags)
  })
})

describe('DELETE /api/tasks/:id', () => {
  it('deletes only the requested task', async () => {
    const taskToDelete = await createTask('Delete me')
    const taskToKeep = await createTask('Keep me')

    const response = await api.delete(`/api/tasks/${taskToDelete.id}`)

    expect(response.status).toBe(204)

    const list = await api.get('/api/tasks')
    expect(list.body).toEqual([taskToKeep])
  })

  it('returns 404 when the task does not exist', async () => {
    const response = await api.delete(`/api/tasks/${crypto.randomUUID()}`)

    expect(response.status).toBe(404)
    expect(response.body).toEqual({ error: 'task not found' })
  })

  it('returns 404 when wrong owner attempts to delete a task', async () => {
    // Arrange: Create a task for user A
    const taskToDelete = await createTask('Try to Delete') // A creates a task
    // Arrange: sign in user B
    const userB = await createSignedInAgent(app, 'userb')
    // Act: B attempts to delete the new task
    const response = await userB.delete(`/api/tasks/${taskToDelete.id}`)
    //Retrieve the task for A
    const task = await api.get('/api/tasks')

    // Assert: status 404 and task still exists
    expect(response.status).toBe(404)
    expect(response.body).toEqual({ error: 'task not found' })
    expect(task.body[0]).toEqual(taskToDelete)
  })
})

describe('invalid task IDs', () => {
  it('returns 400 from PATCH', async () => {
    const response = await api
      .patch('/api/tasks/not-a-uuid')
      .send({ title: 'New title' })

    expect(response.status).toBe(400)
    expect(response.body).toEqual({ error: 'invalid task id' })
  })

  it('returns 400 from DELETE', async () => {
    const response = await api.delete('/api/tasks/not-a-uuid')

    expect(response.status).toBe(400)
    expect(response.body).toEqual({ error: 'invalid task id' })
  })
})

describe('missing JSON body', () => {
  it('returns 400 from POST and saves nothing', async () => {
    const response = await api.post('/api/tasks')

    expect(response.status).toBe(400)
    expect(response.body).toEqual({ error: 'JSON body is required' })

    const list = await api.get('/api/tasks')
    expect(list.body).toEqual([])
  })

  it('returns 400 from PATCH and changes nothing', async () => {
    const task = await createTask('Leave me alone')

    const response = await api.patch(`/api/tasks/${task.id}`)

    expect(response.status).toBe(400)
    expect(response.body).toEqual({ error: 'JSON body is required' })

    const list = await api.get('/api/tasks')
    expect(list.body).toEqual([task])
  })
})
