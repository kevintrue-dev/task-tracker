import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createTask,
  deleteTask,
  getCurrentUser,
  getTasks,
  login,
  logout,
  register,
  SessionExpiredError,
  updateTaskStatus,
  type NewTask,
  type Task,
} from './api'

const user = { id: '1', username: 'kevin' }
const credentials = {
  username: 'kevin',
  password: 'correct horse battery staple',
}
const fetchMock = vi.fn<typeof fetch>()

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function reply(status: number, body?: object) {
  const text = body ? JSON.stringify(body) : null
  fetchMock.mockResolvedValueOnce(new Response(text, { status }))
}

describe('getCurrentUser', () => {
  it('returns the signed-in user', async () => {
    reply(200, { user })

    expect(await getCurrentUser()).toEqual(user)
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/me', { method: 'GET' })
  })

  it('returns null when nobody is signed in', async () => {
    reply(401, { error: 'not authenticated' })

    expect(await getCurrentUser()).toBeNull()
  })

  it('hides the details of a server error', async () => {
    reply(500, { error: 'internal server error' })

    await expect(getCurrentUser()).rejects.toMatchObject({
      status: 500,
      message: 'Something went wrong. Please try again.',
    })
  })

  it('explains when the server cannot be reached', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))

    await expect(getCurrentUser()).rejects.toMatchObject({
      status: undefined,
      message: 'Could not reach the server. Please try again.',
    })
  })
})

describe('login', () => {
  it('sends the credentials as JSON and returns the user', async () => {
    reply(200, { user })

    expect(await login(credentials)).toEqual(user)
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(credentials),
    })
  })

  it("keeps the server's message for a wrong password", async () => {
    reply(401, { error: 'invalid username or password' })

    await expect(login(credentials)).rejects.toMatchObject({
      name: 'ApiError',
      status: 401,
      message: 'invalid username or password',
    })
  })

  it('copes with an error that is not JSON', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response('<h1>Not Found</h1>', { status: 404 }),
    )

    await expect(login(credentials)).rejects.toMatchObject({
      status: 404,
      message: 'Something went wrong. Please try again.',
    })
  })
})

describe('register', () => {
  it('sends the hidden field too and returns the user', async () => {
    reply(201, { user })

    expect(await register({ ...credentials, website: '' })).toEqual(user)

    const [path, options] = fetchMock.mock.calls[0]
    expect(path).toBe('/api/auth/register')
    expect(options?.body).toBe(JSON.stringify({ ...credentials, website: '' }))
  })

  it("keeps the server's message when registration is closed", async () => {
    reply(403, { error: 'registration is closed' })

    await expect(
      register({ ...credentials, website: '' }),
    ).rejects.toMatchObject({
      status: 403,
      message: 'registration is closed',
    })
  })
})

describe('logout', () => {
  it('sends no body and no Content-Type', async () => {
    reply(204)

    await logout()

    expect(fetchMock).toHaveBeenCalledWith('/api/auth/logout', {
      method: 'POST',
    })
  })
})

describe('task requests', () => {
  const newTask: NewTask = {
    title: 'Write tests',
    description: '',
    priority: 'high',
    projectId: 'work',
    dueDate: '',
  }
  const task: Task = {
    ...newTask,
    id: '1',
    description: '',
    status: 'todo',
    tags: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    completedAt: null,
  }

  it('loads the tasks', async () => {
    reply(200, [task])

    expect(await getTasks()).toEqual([task])
    expect(fetchMock).toHaveBeenCalledWith('/api/tasks', { method: 'GET' })
  })

  it('creates a task', async () => {
    reply(201, task)

    expect(await createTask(newTask)).toEqual(task)
    expect(fetchMock).toHaveBeenCalledWith('/api/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newTask),
    })
  })

  it('changes only the status', async () => {
    const done: Task = { ...task, status: 'done' }
    reply(200, done)

    expect(await updateTaskStatus('1', 'done')).toEqual(done)
    expect(fetchMock).toHaveBeenCalledWith('/api/tasks/1', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'done' }),
    })
  })

  it('deletes a task', async () => {
    reply(204)

    await deleteTask('1')

    expect(fetchMock).toHaveBeenCalledWith('/api/tasks/1', {
      method: 'DELETE',
    })
  })

  it.each([
    ['getTasks', () => getTasks()],
    ['createTask', () => createTask(newTask)],
    ['updateTaskStatus', () => updateTaskStatus('1', 'done')],
    ['deleteTask', () => deleteTask('1')],
  ])('%s reports an expired session', async (_name, sendRequest) => {
    reply(401, { error: 'not authenticated' })

    await expect(sendRequest()).rejects.toBeInstanceOf(SessionExpiredError)
  })

  it('does not blame the session for other errors', async () => {
    reply(404, { error: 'task not found' })

    await expect(deleteTask('1')).rejects.toMatchObject({
      name: 'ApiError',
      status: 404,
      message: 'task not found',
    })
  })
})
