import cors from 'cors'
import express from 'express'

type Status = 'todo' | 'in-progress' | 'done'
type Priority = 'low' | 'medium' | 'high'

interface Task {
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

const app = express()
const port = Number(process.env.PORT ?? 3001)

app.use(cors())
app.use(express.json())

// In-memory for now. Postgres replaces this array next.
let tasks: Task[] = [
  {
    id: '1',
    title: 'Build task tracker UI',
    description: 'Projects, priorities, due dates, search and filters.',
    status: 'in-progress',
    priority: 'high',
    projectId: 'learning',
    dueDate: new Date().toISOString().slice(0, 10),
    tags: ['react', 'typescript'],
    createdAt: new Date().toISOString(),
    completedAt: null,
  },
  {
    id: '2',
    title: 'Add Express API',
    description: 'Move tasks out of local state into a real backend.',
    status: 'todo',
    priority: 'high',
    projectId: 'learning',
    dueDate: '',
    tags: ['node', 'api'],
    createdAt: new Date().toISOString(),
    completedAt: null,
  },
  {
    id: '3',
    title: 'Install Docker Desktop',
    description: 'WSL 2 backend, hello-world verified.',
    status: 'done',
    priority: 'medium',
    projectId: 'learning',
    dueDate: '',
    tags: ['docker'],
    createdAt: new Date().toISOString(),
    completedAt: new Date().toISOString(),
  },
]

const statuses: Status[] = ['todo', 'in-progress', 'done']
const priorities: Priority[] = ['low', 'medium', 'high']

app.get('/api/health', (_req, res) => {
  res.json({ ok: true })
})

app.get('/api/tasks', (_req, res) => {
  res.json(tasks)
})

app.post('/api/tasks', (req, res) => {
  const { title, description, priority, projectId, dueDate, tags } = req.body

  if (typeof title !== 'string' || !title.trim()) {
    return res.status(400).json({ error: 'title is required' })
  }
  if (priority !== undefined && !priorities.includes(priority)) {
    return res.status(400).json({ error: 'invalid priority' })
  }

  const task: Task = {
    id: crypto.randomUUID(),
    title: title.trim(),
    description: typeof description === 'string' ? description : '',
    status: 'todo',
    priority: priority ?? 'medium',
    projectId: typeof projectId === 'string' ? projectId : 'personal',
    dueDate: typeof dueDate === 'string' ? dueDate : '',
    tags: Array.isArray(tags) ? tags.filter((t) => typeof t === 'string') : [],
    createdAt: new Date().toISOString(),
    completedAt: null,
  }

  tasks = [task, ...tasks]
  return res.status(201).json(task)
})

app.patch('/api/tasks/:id', (req, res) => {
  const task = tasks.find((t) => t.id === req.params.id)
  if (!task) {
    return res.status(404).json({ error: 'task not found' })
  }

  const { title, description, status, priority, projectId, dueDate, tags } =
    req.body

  if (status !== undefined && !statuses.includes(status)) {
    return res.status(400).json({ error: 'invalid status' })
  }
  if (priority !== undefined && !priorities.includes(priority)) {
    return res.status(400).json({ error: 'invalid priority' })
  }

  if (typeof title === 'string' && title.trim()) task.title = title.trim()
  if (typeof description === 'string') task.description = description
  if (typeof projectId === 'string') task.projectId = projectId
  if (typeof dueDate === 'string') task.dueDate = dueDate
  if (Array.isArray(tags)) {
    task.tags = tags.filter((t) => typeof t === 'string')
  }
  if (priority !== undefined) task.priority = priority
  if (status !== undefined) {
    task.status = status
    task.completedAt = status === 'done' ? new Date().toISOString() : null
  }

  return res.json(task)
})

app.delete('/api/tasks/:id', (req, res) => {
  const before = tasks.length
  tasks = tasks.filter((t) => t.id !== req.params.id)
  if (tasks.length === before) {
    return res.status(404).json({ error: 'task not found' })
  }
  return res.status(204).send()
})

app.listen(port, () => {
  console.log(`API listening on http://localhost:${port}`)
})
