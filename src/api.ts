export type Status = 'todo' | 'in-progress' | 'done'
export type Priority = 'low' | 'medium' | 'high'

export interface Task {
  id: string
  title: string
  description: string
  status: Status
  priority: Priority
  projectId: string
  dueDate: string
  tags: string[]
  createdAt: string
  completedAt: string | null
}

export interface NewTask {
  title: string
  description: string
  priority: Priority
  projectId: string
  dueDate: string
}

export interface AuthUser {
  id: string
  username: string
}

export interface Credentials {
  username: string
  password: string
}

export interface Registration extends Credentials {
  // The hidden field that only bots fill in.
  website: string
}

// The message is always safe to show to the user.
export class ApiError extends Error {
  // undefined means the server could not be reached at all.
  readonly status: number | undefined

  constructor(message: string, status?: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

// A signed-in request was refused, so the session has ended.
export class SessionExpiredError extends Error {
  constructor() {
    super('Your session expired. Please sign in again.')
    this.name = 'SessionExpiredError'
  }
}

async function readErrorMessage(response: Response): Promise<string> {
  // Messages below 500 are written for users. The rest are server problems.
  if (response.status < 500) {
    try {
      const body = (await response.json()) as { error?: unknown }
      if (typeof body.error === 'string') return body.error
    } catch {
      // Not JSON, so use the general message below.
    }
  }
  return 'Something went wrong. Please try again.'
}

async function send(
  method: string,
  path: string,
  body?: object,
): Promise<Response> {
  const options: RequestInit = { method }
  if (body) {
    options.headers = { 'Content-Type': 'application/json' }
    options.body = JSON.stringify(body)
  }

  let response: Response
  try {
    response = await fetch(path, options)
  } catch {
    throw new ApiError('Could not reach the server. Please try again.')
  }

  if (!response.ok) {
    throw new ApiError(await readErrorMessage(response), response.status)
  }
  return response
}

async function readUser(response: Response): Promise<AuthUser> {
  const body = (await response.json()) as { user: AuthUser }
  return body.user
}

// Returns null when nobody is signed in.
export async function getCurrentUser(): Promise<AuthUser | null> {
  try {
    return await readUser(await send('GET', '/api/auth/me'))
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null
    throw error
  }
}

export async function login(credentials: Credentials): Promise<AuthUser> {
  return readUser(await send('POST', '/api/auth/login', credentials))
}

export async function register(registration: Registration): Promise<AuthUser> {
  return readUser(await send('POST', '/api/auth/register', registration))
}

export async function logout(): Promise<void> {
  await send('POST', '/api/auth/logout')
}

// For requests that need a session. Login must not use this, because there
// a 401 means the username or password was wrong.
async function sendSignedIn(
  method: string,
  path: string,
  body?: object,
): Promise<Response> {
  try {
    return await send(method, path, body)
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      throw new SessionExpiredError()
    }
    throw error
  }
}

export async function getTasks(): Promise<Task[]> {
  const response = await sendSignedIn('GET', '/api/tasks')
  return (await response.json()) as Task[]
}

export async function createTask(task: NewTask): Promise<Task> {
  const response = await sendSignedIn('POST', '/api/tasks', task)
  return (await response.json()) as Task
}

export async function updateTaskStatus(
  id: string,
  status: Status,
): Promise<Task> {
  const response = await sendSignedIn('PATCH', `/api/tasks/${id}`, { status })
  return (await response.json()) as Task
}

export async function deleteTask(id: string): Promise<void> {
  await sendSignedIn('DELETE', `/api/tasks/${id}`)
}
