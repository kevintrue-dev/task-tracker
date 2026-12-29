import { StrictMode } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Task } from './api'
import App from './App'

const user = { id: '1', username: 'kevin' }
const task: Task = {
  id: '1',
  title: 'Go to Dinner',
  description: '',
  status: 'todo',
  priority: 'medium',
  projectId: 'personal',
  dueDate: '',
  tags: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  completedAt: null,
}
const fetchMock = vi.fn<typeof fetch>()

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

// Each call prepares the answer to the next request.
function reply(status: number, body?: object) {
  const text = body ? JSON.stringify(body) : null
  fetchMock.mockResolvedValueOnce(new Response(text, { status }))
}

async function signIn() {
  fireEvent.change(await screen.findByLabelText('Username'), {
    target: { value: 'kevin' },
  })
  fireEvent.change(screen.getByLabelText('Password'), {
    target: { value: 'correct horse battery staple' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
}

describe('App', () => {
  it('shows neither the form nor the tasks while checking', () => {
    // This request never gets an answer.
    fetchMock.mockReturnValueOnce(new Promise(() => {}))
    render(<App />)

    expect(screen.getByText('Loading…')).toBeInTheDocument()
    expect(screen.queryByLabelText('Username')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Search tasks')).not.toBeInTheDocument()
  })

  it('shows the form, and asks for no tasks, when signed out', async () => {
    reply(401, { error: 'not authenticated' })
    render(<App />)

    expect(await screen.findByLabelText('Username')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('shows the username and tasks when already signed in', async () => {
    reply(200, { user })
    reply(200, [task])
    render(<App />)

    expect(await screen.findByText('Go to Dinner')).toBeInTheDocument()
    expect(screen.getByText('kevin')).toBeInTheDocument()
    expect(screen.queryByLabelText('Username')).not.toBeInTheDocument()
  })

  it('shows the tasks after signing in', async () => {
    reply(401, { error: 'not authenticated' })
    reply(200, { user })
    reply(200, [task])
    render(<App />)

    await signIn()

    expect(await screen.findByText('Go to Dinner')).toBeInTheDocument()
    expect(screen.queryByLabelText('Username')).not.toBeInTheDocument()
  })

  it('offers to try again when the server is unreachable', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    render(<App />)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not check whether you are signed in.',
    )
    expect(screen.queryByLabelText('Username')).not.toBeInTheDocument()

    reply(401, { error: 'not authenticated' })
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))

    expect(await screen.findByLabelText('Username')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('ignores a late answer after signing in', async () => {
    let answerLate!: (response: Response) => void
    fetchMock.mockReturnValueOnce(
      new Promise((resolve) => {
        answerLate = resolve
      }),
    )
    reply(401, { error: 'not authenticated' })
    reply(200, { user })
    // StrictMode runs effects twice, so the tasks are loaded twice too.
    reply(200, [task])
    reply(200, [task])
    render(
      <StrictMode>
        <App />
      </StrictMode>,
    )

    await signIn()
    await screen.findByText('Go to Dinner')

    await act(async () => {
      answerLate(new Response('{}', { status: 401 }))
      // Give the late answer time to do any damage.
      await new Promise((resolve) => setTimeout(resolve, 20))
    })

    expect(screen.getByText('Go to Dinner')).toBeInTheDocument()
    expect(screen.queryByLabelText('Username')).not.toBeInTheDocument()
  })
})
