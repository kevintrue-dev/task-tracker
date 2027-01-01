import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Task } from './api'
import TaskBoard from './TaskBoard'

const uiTask: Task = {
  id: '1',
  title: 'Build task tracker UI',
  description: '',
  status: 'todo',
  priority: 'high',
  projectId: 'learning',
  dueDate: '',
  tags: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  completedAt: null,
}
const dinnerTask: Task = { ...uiTask, id: '2', title: 'Go to Dinner' }
const fetchMock = vi.fn<typeof fetch>()
const onSessionExpired = vi.fn()

beforeEach(() => {
  fetchMock.mockReset()
  onSessionExpired.mockReset()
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

describe('TaskBoard', () => {
  it('shows the tasks from the server', async () => {
    reply(200, [uiTask, dinnerTask])
    render(<TaskBoard onSessionExpired={onSessionExpired} />)

    expect(await screen.findByText('Build task tracker UI')).toBeInTheDocument()
    expect(screen.getByText('Go to Dinner')).toBeInTheDocument()
  })

  it('filters tasks by search text', async () => {
    reply(200, [uiTask, dinnerTask])
    render(<TaskBoard onSessionExpired={onSessionExpired} />)
    await screen.findByText('Go to Dinner')

    fireEvent.change(screen.getByLabelText('Search tasks'), {
      target: { value: 'dinner' },
    })

    expect(screen.getByText('Go to Dinner')).toBeInTheDocument()
    expect(screen.queryByText('Build task tracker UI')).not.toBeInTheDocument()
  })

  it('shows an error when the tasks cannot be loaded', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    render(<TaskBoard onSessionExpired={onSessionExpired} />)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not load tasks',
    )
  })

  it('adds a task and empties the title', async () => {
    reply(200, [])
    render(<TaskBoard onSessionExpired={onSessionExpired} />)
    await screen.findByText('No tasks match those filters.')
    const titleInput = screen.getByLabelText('New task title')

    reply(201, dinnerTask)
    fireEvent.change(titleInput, { target: { value: 'Go to Dinner' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add task' }))

    expect(await screen.findByText('Go to Dinner')).toBeInTheDocument()
    expect(titleInput).toHaveValue('')
  })

  it('adds a task with a description', async () => {
    reply(200, [])
    render(<TaskBoard onSessionExpired={onSessionExpired} />)
    await screen.findByText('No tasks match those filters.')
    const descriptionInput = screen.getByLabelText('New task description')

    reply(201, { ...dinnerTask, description: 'Book a table' })
    fireEvent.change(screen.getByLabelText('New task title'), {
      target: { value: 'Go to Dinner' },
    })
    fireEvent.change(descriptionInput, { target: { value: ' Book a table ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add task' }))

    expect(await screen.findByText('Book a table')).toBeInTheDocument()
    const body = String(fetchMock.mock.calls[1][1]?.body)
    expect(JSON.parse(body)).toMatchObject({ description: 'Book a table' })
    expect(descriptionInput).toHaveValue('')
  })

  it('keeps the typed title when adding fails', async () => {
    reply(200, [])
    render(<TaskBoard onSessionExpired={onSessionExpired} />)
    await screen.findByText('No tasks match those filters.')
    const titleInput = screen.getByLabelText('New task title')

    reply(500)
    fireEvent.change(titleInput, { target: { value: 'Go to Dinner' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add task' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not add task.',
    )
    expect(titleInput).toHaveValue('Go to Dinner')
  })

  it('shows the server message when the task limit is reached', async () => {
    // Arrange
    const message =
      'You have reached the maximum of 200 tasks. Delete a task, then try again.'
    reply(200, [])
    render(<TaskBoard onSessionExpired={onSessionExpired} />)
    await screen.findByText('No tasks match those filters.')
    const titleInput = screen.getByLabelText('New task title')
    // Act: create replay and click button
    reply(409, { error: message })
    fireEvent.change(titleInput, { target: { value: 'Go to Dinner' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add task' }))
    //Assert: the alert box pops up with correct message
    expect(await screen.findByRole('alert')).toHaveTextContent(message)
    expect(titleInput).toHaveValue('Go to Dinner')
  })
  it('shows that the server could not be reached when adding a task', async () => {
    // Arrange
    const message = 'Could not reach the server. Please try again.'
    reply(200, [])
    render(<TaskBoard onSessionExpired={onSessionExpired} />)
    await screen.findByText('No tasks match those filters.')
    const titleInput = screen.getByLabelText('New task title')
    // Act: create replay and click button
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    fireEvent.change(titleInput, { target: { value: 'Go to Dinner' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add task' }))
    //Assert: the alert box pops up with correct message
    expect(await screen.findByRole('alert')).toHaveTextContent(message)
    expect(titleInput).toHaveValue('Go to Dinner')
  })

  it('changes the status of a task', async () => {
    reply(200, [uiTask])
    render(<TaskBoard onSessionExpired={onSessionExpired} />)
    const status = await screen.findByLabelText(
      'Status for Build task tracker UI',
    )

    reply(200, { ...uiTask, status: 'done' })
    fireEvent.change(status, { target: { value: 'done' } })

    await waitFor(() => expect(status).toHaveValue('done'))
  })

  it('deletes a task', async () => {
    reply(200, [uiTask])
    render(<TaskBoard onSessionExpired={onSessionExpired} />)
    const title = await screen.findByText('Build task tracker UI')

    reply(204)
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))

    await waitFor(() => expect(title).not.toBeInTheDocument())
  })

  it('keeps the task when deleting fails, then clears the error', async () => {
    reply(200, [uiTask])
    render(<TaskBoard onSessionExpired={onSessionExpired} />)
    const title = await screen.findByText('Build task tracker UI')
    const deleteButton = screen.getByRole('button', { name: 'Delete' })

    reply(500)
    fireEvent.click(deleteButton)
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not delete task.',
    )
    expect(title).toBeInTheDocument()

    reply(204)
    fireEvent.click(deleteButton)
    await waitFor(() => expect(title).not.toBeInTheDocument())
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('TaskBoard with an expired session', () => {
  const message = 'Your session expired. Please sign in again.'

  it('reports it when loading the tasks', async () => {
    reply(401)
    render(<TaskBoard onSessionExpired={onSessionExpired} />)

    await waitFor(() => expect(onSessionExpired).toHaveBeenCalledWith(message))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it.each([
    [
      'adding a task',
      () => {
        fireEvent.change(screen.getByLabelText('New task title'), {
          target: { value: 'Water the plants' },
        })
        fireEvent.click(screen.getByRole('button', { name: 'Add task' }))
      },
    ],
    [
      'changing a status',
      () =>
        fireEvent.change(screen.getByLabelText('Status for Go to Dinner'), {
          target: { value: 'done' },
        }),
    ],
    [
      'deleting a task',
      () => fireEvent.click(screen.getByRole('button', { name: 'Delete' })),
    ],
  ])('reports it when %s', async (_name, doAction) => {
    reply(200, [dinnerTask])
    render(<TaskBoard onSessionExpired={onSessionExpired} />)
    await screen.findByText('Go to Dinner')

    reply(401)
    doAction()

    await waitFor(() => expect(onSessionExpired).toHaveBeenCalledWith(message))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
