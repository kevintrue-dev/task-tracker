import path from 'node:path'
import { fileURLToPath } from 'node:url'
import express from 'express'
import type pg from 'pg'
import {
  toTask,
  type Priority,
  type Status,
  type Task,
  type TaskRow,
} from './db.js'
import { createBasicAuth, type BasicAuthCredentials } from './basicAuth.js'
import { apiErrorHandler, requireJson } from './http.js'
import { createAuthRoutes } from './authRoutes.js'
import type { RegistrationMode } from './config.js'
import { createRequireAuth, getCurrentUser } from './requireAuth.js'

const statuses: Status[] = ['todo', 'in-progress', 'done']
const priorities: Priority[] = ['low', 'medium', 'high']

const distPath = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'dist',
)

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function isUuid(value: string): boolean {
  return uuidPattern.test(value)
}

function isRealDate(text: string) {
  const date = new Date(text)
  if (Number.isNaN(date.getTime())) return false
  return text === date.toISOString().slice(0, 10) // is the date that comes back the same as text?
}
export interface AppOptions {
  basicAuth?: BasicAuthCredentials
  secureCookies?: boolean
  registrationMode?: RegistrationMode
  maxAccounts?: number
  maxFailedLogins?: number
  maxRegistrations?: number
  trustProxyHops?: number
}

export function createApp(
  pool: pg.Pool,
  {
    basicAuth,
    secureCookies = true,
    registrationMode = 'closed',
    maxAccounts = 50,
    maxFailedLogins = 10,
    maxRegistrations = 10,
    trustProxyHops = 0,
  }: AppOptions = {},
): express.Express {
  const app = express()

  // Left unset at 0, so the rate limiter warns us if a proxy shows up.
  if (trustProxyHops > 0) {
    app.set('trust proxy', trustProxyHops)
  }

  if (basicAuth) {
    app.use(createBasicAuth(basicAuth))
  }

  app.use('/api', requireJson, express.json())

  app.get('/api/health', async (_req, res) => {
    try {
      await pool.query('SELECT 1')
      res.json({ ok: true, database: 'connected' })
    } catch {
      res.status(500).json({ ok: false, database: 'unavailable' })
    }
  })

  app.use(
    '/api/auth',
    createAuthRoutes(pool, {
      secureCookies,
      registrationMode,
      maxAccounts,
      maxFailedLogins,
      maxRegistrations,
    }),
  )

  // Everything under /api/tasks needs a signed-in user.
  app.use('/api/tasks', createRequireAuth(pool))

  app.get('/api/tasks', async (req, res) => {
    const user = getCurrentUser(req)
    const { rows } = await pool.query<TaskRow>(
      'SELECT * FROM tasks WHERE user_id = $1 ORDER BY created_at DESC',
      [user.id],
    )
    res.json(rows.map(toTask))
  })

  app.post('/api/tasks', async (req, res) => {
    if (req.body === undefined) {
      return res.status(400).json({ error: 'JSON body is required' })
    }

    const { title, description, priority, projectId, dueDate, tags } = req.body

    if (typeof title !== 'string' || !title.trim()) {
      return res.status(400).json({ error: 'title is required' })
    }
    if (priority !== undefined && !priorities.includes(priority)) {
      return res.status(400).json({ error: 'invalid priority' })
    }
    const user = getCurrentUser(req)
    const { rows } = await pool.query<TaskRow>(
      `INSERT INTO tasks
        (id, title, description, status, priority, project_id, due_date, tags,user_id)
       VALUES ($1, $2, $3, 'todo', $4, $5, $6, $7,$8)
       RETURNING *`,
      [
        crypto.randomUUID(),
        title.trim(),
        typeof description === 'string' ? description : '',
        priority ?? 'medium',
        typeof projectId === 'string' ? projectId : 'personal',
        typeof dueDate === 'string' ? dueDate : '',
        Array.isArray(tags) ? tags.filter((t) => typeof t === 'string') : [],
        user.id,
      ],
    )

    return res.status(201).json(toTask(rows[0]))
  })

  app.patch('/api/tasks/:id', async (req, res) => {
    const currentUser = getCurrentUser(req)
    if (!isUuid(req.params.id)) {
      return res.status(400).json({ error: 'invalid task id' })
    }

    if (req.body === undefined) {
      return res.status(400).json({ error: 'JSON body is required' })
    }

    const { title, description, status, priority, projectId, dueDate, tags } =
      req.body

    if (
      title !== undefined &&
      (typeof title !== 'string' ||
        title.trim().length === 0 ||
        title.trim().length > 200)
    ) {
      return res.status(400).json({ error: 'invalid title' })
    }

    if (
      description !== undefined &&
      (typeof description !== 'string' || description.length > 2000)
    ) {
      return res.status(400).json({ error: 'invalid description' })
    }

    if (
      projectId !== undefined &&
      (typeof projectId !== 'string' ||
        projectId.trim().length === 0 ||
        projectId.length > 50)
    ) {
      return res.status(400).json({ error: 'invalid project' })
    }

    if (
      dueDate !== undefined &&
      (typeof dueDate !== 'string' ||
        (dueDate !== '' &&
          (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate) || !isRealDate(dueDate))))
    ) {
      return res.status(400).json({ error: 'invalid due date' })
    }

    if (
      tags !== undefined &&
      (!Array.isArray(tags) ||
        tags.length > 10 ||
        tags.some((tag) => typeof tag !== 'string') ||
        tags.some((tag) => tag.trim() === '') ||
        tags.some((tag) => tag.length > 30))
    ) {
      return res.status(400).json({ error: 'invalid tags' })
    }

    if (status !== undefined && !statuses.includes(status)) {
      return res.status(400).json({ error: 'invalid status' })
    }
    if (priority !== undefined && !priorities.includes(priority)) {
      return res.status(400).json({ error: 'invalid priority' })
    }

    const { rows: existing } = await pool.query<TaskRow>(
      'SELECT * FROM tasks WHERE id = $1 AND user_id = $2',
      [req.params.id, currentUser.id],
    )
    if (existing.length === 0) {
      return res.status(404).json({ error: 'task not found' })
    }

    const current = toTask(existing[0])
    const next: Task = {
      ...current,
      title:
        typeof title === 'string' && title.trim()
          ? title.trim()
          : current.title,
      description:
        typeof description === 'string' ? description : current.description,
      status: status ?? current.status,
      priority: priority ?? current.priority,
      projectId: typeof projectId === 'string' ? projectId : current.projectId,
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
       WHERE id = $1 AND user_id = $10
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
        currentUser.id,
      ],
    )

    return res.json(toTask(rows[0]))
  })

  app.delete('/api/tasks/:id', async (req, res) => {
    if (!isUuid(req.params.id)) {
      return res.status(400).json({ error: 'invalid task id' })
    }
    const user = getCurrentUser(req)
    const result = await pool.query(
      'DELETE FROM tasks WHERE id = $1 AND user_id= $2',
      [req.params.id, user.id],
    )
    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'task not found' })
    }
    return res.status(204).send()
  })
  // Reached only when no API route above answered.
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'not found' })
  })

  app.use('/api', apiErrorHandler)
  app.use(express.static(distPath))
  app.get(/^(?!\/api).*/, (_req, res) => {
    res.sendFile(path.join(distPath, 'index.html'))
  })

  return app
}
