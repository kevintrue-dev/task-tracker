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

export function getDatabaseUrl(): string {
  return (
    process.env.DATABASE_URL ??
    'postgres://tasktracker:tasktracker@localhost:5432/tasktracker'
  )
}