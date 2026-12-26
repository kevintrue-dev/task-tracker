import pg from 'pg'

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

export interface TaskRow {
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

export function toTask(row: TaskRow): Task {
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

export function createPool(connectionString: string): pg.Pool {
  return new pg.Pool({ connectionString })
}

export async function createSchema(pool: pg.Pool): Promise<void> {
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
}

export async function seedIfEmpty(pool: pg.Pool): Promise<void> {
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