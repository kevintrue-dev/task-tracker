import cors from 'cors'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import express from 'express'
import pg from 'pg'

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

interface TaskRow {
  id: string
  title: string
  description: string
  status: Status
  priority: Priority
  project_id: string
  due_date: string
  tags: string[]
  created_at: Date
  completed_at: Date | null
}

const app = express()
const port = Number(process.env.PORT ?? 3001)
const databaseUrl =
  process.env.DATABASE_URL ??
  'postgres://tasktracker:tasktracker@localhost:5432/tasktracker'

const pool = new pg.Pool({ connectionString: databaseUrl })

app.use(cors())
app.use(express.json())

const statuses: Status[] = ['todo', 'in-progress', 'done']
const priorities: Priority[] = ['low', 'medium', 'high']

function toTask(row: TaskRow): Task {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    status: row.status,
    priority: row.priority,
    projectId: row.project_id,
    dueDate: row.due_date,
    tags: row.tags,
    createdAt: row.created_at.toISOString(),
    completedAt: row.completed_at?.toISOString() ?? null,
  }
}

async function initDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS tasks (
      id UUID PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'todo',
      priority TEXT NOT NULL DEFAULT 'medium',
      project_id TEXT NOT NULL DEFAULT 'personal',
      due_date TEXT NOT NULL DEFAULT '',
      tags TEXT[] NOT NULL DEFAULT '{}',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      completed_at TIMESTAMPTZ
    )
  `)

  const { rows } = await pool.query<{ count: string }>(
    'SELECT COUNT(*) AS count FROM tasks',
  )
  if (Number(rows[0].count) > 0) return

  const seed: Array<Omit<Task, 'id' | 'createdAt'>> = [
    {
      title: 'Build task tracker UI',
      description: 'Projects, priorities, due dates, search and filters.',
      status: 'in-progress',
      priority: 'high',
      projectId: 'learning',
      dueDate: new Date().toISOString().slice(0, 10),
      tags: ['react', 'typescript'],
      completedAt: null,
    },
    {
      title: 'Add Express API',
      description: 'Move tasks out of local state into a real backend.',
      status: 'todo',
      priority: 'high',
      projectId: 'learning',
      dueDate: '',
      tags: ['node', 'api'],
      completedAt: null,
    },
    {
      title: 'Install Docker Desktop',
      description: 'WSL 2 backend, hello-world verified.',
      status: 'done',
      priority: 'medium',
      projectId: 'learning',
      dueDate: '',
      tags: ['docker'],
      completedAt: new Date().toISOString(),
    },
  ]

  for (const task of seed) {
    await pool.query(
      `INSERT INTO tasks
        (id, title, description, status, priority, project_id, due_date, tags, completed_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        crypto.randomUUID(),
        task.title,
        task.description,
        task.status,
        task.priority,
        task.projectId,
        task.dueDate,
        task.tags,
        task.completedAt,
      ],
    )
  }
}

app.get('/api/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1')
    res.json({ ok: true, database: 'connected' })
  } catch {
    res.status(500).json({ ok: false, database: 'unavailable' })
  }
})

app.get('/api/tasks', async (_req, res) => {
  const { rows } = await pool.query<TaskRow>(
    'SELECT * FROM tasks ORDER BY created_at DESC',
  )
  res.json(rows.map(toTask))
})

app.post('/api/tasks', async (req, res) => {
  const { title, description, priority, projectId, dueDate, tags } = req.body

  if (typeof title !== 'string' || !title.trim()) {
    return res.status(400).json({ error: 'title is required' })
  }
  if (priority !== undefined && !priorities.includes(priority)) {
    return res.status(400).json({ error: 'invalid priority' })
  }

  const { rows } = await pool.query<TaskRow>(
    `INSERT INTO tasks
      (id, title, description, status, priority, project_id, due_date, tags)
     VALUES ($1, $2, $3, 'todo', $4, $5, $6, $7)
     RETURNING *`,
    [
      crypto.randomUUID(),
      title.trim(),
      typeof description === 'string' ? description : '',
      priority ?? 'medium',
      typeof projectId === 'string' ? projectId : 'personal',
      typeof dueDate === 'string' ? dueDate : '',
      Array.isArray(tags) ? tags.filter((t) => typeof t === 'string') : [],
    ],
  )

  return res.status(201).json(toTask(rows[0]))
})

app.patch('/api/tasks/:id', async (req, res) => {
  const { title, description, status, priority, projectId, dueDate, tags } =
    req.body

  if (status !== undefined && !statuses.includes(status)) {
    return res.status(400).json({ error: 'invalid status' })
  }
  if (priority !== undefined && !priorities.includes(priority)) {
    return res.status(400).json({ error: 'invalid priority' })
  }

  const { rows: existing } = await pool.query<TaskRow>(
    'SELECT * FROM tasks WHERE id = $1',
    [req.params.id],
  )
  if (existing.length === 0) {
    return res.status(404).json({ error: 'task not found' })
  }

  const current = toTask(existing[0])
  const next: Task = {
    ...current,
    title:
      typeof title === 'string' && title.trim() ? title.trim() : current.title,
    description:
      typeof description === 'string' ? description : current.description,
    status: status ?? current.status,
    priority: priority ?? current.priority,
    projectId:
      typeof projectId === 'string' ? projectId : current.projectId,
    dueDate: typeof dueDate === 'string' ? dueDate : current.dueDate,
    tags: Array.isArray(tags)
      ? tags.filter((t) => typeof t === 'string')
      : current.tags,
    completedAt:
      status === undefined
        ? current.completedAt
        : status === 'done'
          ? new Date().toISOString()
          : null,
  }

  const { rows } = await pool.query<TaskRow>(
    `UPDATE tasks SET
       title = $2,
       description = $3,
       status = $4,
       priority = $5,
       project_id = $6,
       due_date = $7,
       tags = $8,
       completed_at = $9
     WHERE id = $1
     RETURNING *`,
    [
      next.id,
      next.title,
      next.description,
      next.status,
      next.priority,
      next.projectId,
      next.dueDate,
      next.tags,
      next.completedAt,
    ],
  )

  return res.json(toTask(rows[0]))
})

app.delete('/api/tasks/:id', async (req, res) => {
  const result = await pool.query('DELETE FROM tasks WHERE id = $1', [
    req.params.id,
  ])
  if (result.rowCount === 0) {
    return res.status(404).json({ error: 'task not found' })
  }
  return res.status(204).send()
})

const distPath = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'dist',
)
app.use(express.static(distPath))
app.get(/^(?!\/api).*/, (_req, res) => {
  res.sendFile(path.join(distPath, 'index.html'))
})

initDatabase()
  .then(() => {
    app.listen(port, () => {
      console.log(`API listening on http://localhost:${port}`)
    })
  })
  .catch((error) => {
    console.error('Could not connect to Postgres. Is Docker db running?', error)
    process.exit(1)
  })
