import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'

const tasks = [
  {
    id: '1',
    title: 'Build task tracker UI',
    description: 'Projects and filters',
    status: 'in-progress',
    priority: 'high',
    projectId: 'learning',
    dueDate: '',
    tags: ['react'],
    createdAt: new Date().toISOString(),
    completedAt: null,
  },
  {
    id: '2',
    title: 'Go to Dinner',
    description: '',
    status: 'todo',
    priority: 'medium',
    projectId: 'personal',
    dueDate: '',
    tags: [],
    createdAt: new Date().toISOString(),
    completedAt: null,
  },
]

describe('App', () => {
  afterEach(() => cleanup())

  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('loads and shows tasks from the API', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => tasks,
      }),
    )

    render(<App />)

    expect(await screen.findByText('Build task tracker UI')).toBeInTheDocument()
    expect(screen.getByText('Go to Dinner')).toBeInTheDocument()
  })

  it('filters tasks by search text', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => tasks,
      }),
    )

    render(<App />)
    await screen.findByText('Go to Dinner')

    fireEvent.change(screen.getByLabelText('Search tasks'), {
      target: { value: 'dinner' },
    })

    expect(screen.getByText('Go to Dinner')).toBeInTheDocument()
    expect(screen.queryByText('Build task tracker UI')).not.toBeInTheDocument()
  })

  it('shows an error when the API cannot load tasks', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))

    render(<App />)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not load tasks',
    )
  })
})
