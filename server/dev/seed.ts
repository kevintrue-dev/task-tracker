import type pg from 'pg'
import type { Task } from '../db.js'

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