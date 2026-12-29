import { useEffect, useMemo, useState } from 'react'

type Status = 'todo' | 'in-progress' | 'done'
type Priority = 'low' | 'medium' | 'high'

interface Project {
  id: string
  name: string
}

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

const projects: Project[] = [
  { id: 'personal', name: 'Personal' },
  { id: 'work', name: 'Work' },
  { id: 'learning', name: 'Learning' },
]

function TaskBoard() {
  const [tasks, setTasks] = useState<Task[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [title, setTitle] = useState('')
  const [projectId, setProjectId] = useState(projects[0].id)
  const [priority, setPriority] = useState<Priority>('medium')
  const [dueDate, setDueDate] = useState('')
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | Status>('all')
  const [projectFilter, setProjectFilter] = useState('all')

  const today = new Date().toISOString().slice(0, 10)

  useEffect(() => {
    fetch('/api/tasks')
      .then((response) => {
        if (!response.ok) throw new Error(`API returned ${response.status}`)
        return response.json() as Promise<Task[]>
      })
      .then(setTasks)
      .catch(() =>
        setError('Could not load tasks. Is the API running on port 3001?'),
      )
      .finally(() => setLoading(false))
  }, [])

  const stats = useMemo(
    () => ({
      total: tasks.length,
      open: tasks.filter((t) => t.status !== 'done').length,
      overdue: tasks.filter(
        (t) => t.status !== 'done' && t.dueDate && t.dueDate < today,
      ).length,
      dueToday: tasks.filter((t) => t.status !== 'done' && t.dueDate === today)
        .length,
      done: tasks.filter((t) => t.status === 'done').length,
    }),
    [tasks, today],
  )

  const visibleTasks = useMemo(() => {
    const query = search.trim().toLowerCase()
    return tasks
      .filter((t) => statusFilter === 'all' || t.status === statusFilter)
      .filter((t) => projectFilter === 'all' || t.projectId === projectFilter)
      .filter(
        (t) =>
          !query ||
          t.title.toLowerCase().includes(query) ||
          t.description.toLowerCase().includes(query) ||
          t.tags.some((tag) => tag.toLowerCase().includes(query)),
      )
      .sort((a, b) => {
        if (a.status === 'done' && b.status !== 'done') return 1
        if (b.status === 'done' && a.status !== 'done') return -1
        return (a.dueDate || '9999').localeCompare(b.dueDate || '9999')
      })
  }, [tasks, search, statusFilter, projectFilter])

  async function addTask(event: React.FormEvent) {
    event.preventDefault()
    const cleanTitle = title.trim()
    if (!cleanTitle) return

    const response = await fetch('/api/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: cleanTitle, priority, projectId, dueDate }),
    })
    if (!response.ok) {
      setError('Could not add task.')
      return
    }
    const task = (await response.json()) as Task
    setTasks((current) => [task, ...current])
    setTitle('')
    setDueDate('')
  }

  async function setStatus(id: string, status: Status) {
    const response = await fetch(`/api/tasks/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    })
    if (!response.ok) {
      setError('Could not update task.')
      return
    }
    const updated = (await response.json()) as Task
    setTasks((current) => current.map((t) => (t.id === id ? updated : t)))
  }

  async function deleteTask(id: string) {
    const response = await fetch(`/api/tasks/${id}`, { method: 'DELETE' })
    if (!response.ok) {
      setError('Could not delete task.')
      return
    }
    setTasks((current) => current.filter((t) => t.id !== id))
  }

  function projectName(id: string) {
    return projects.find((p) => p.id === id)?.name ?? 'Unknown'
  }

  return (
    <>
      <section className="stats" aria-label="Task summary">
        <div>
          <strong>{stats.total}</strong>
          <span>Total</span>
        </div>
        <div>
          <strong>{stats.open}</strong>
          <span>Open</span>
        </div>
        <div>
          <strong>{stats.dueToday}</strong>
          <span>Due today</span>
        </div>
        <div>
          <strong>{stats.overdue}</strong>
          <span>Overdue</span>
        </div>
        <div>
          <strong>{stats.done}</strong>
          <span>Done</span>
        </div>
      </section>

      <form className="task-form" onSubmit={addTask}>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="New task title"
          aria-label="New task title"
        />
        <select
          value={projectId}
          onChange={(e) => setProjectId(e.target.value)}
          aria-label="Project"
        >
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <select
          value={priority}
          onChange={(e) => setPriority(e.target.value as Priority)}
          aria-label="Priority"
        >
          <option value="low">Low</option>
          <option value="medium">Medium</option>
          <option value="high">High</option>
        </select>
        <input
          type="date"
          value={dueDate}
          onChange={(e) => setDueDate(e.target.value)}
          aria-label="Due date"
        />
        <button type="submit">Add task</button>
      </form>

      <section className="filters">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search title, description, tag"
          aria-label="Search tasks"
        />
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'all' | Status)}
          aria-label="Filter by status"
        >
          <option value="all">All statuses</option>
          <option value="todo">Todo</option>
          <option value="in-progress">In progress</option>
          <option value="done">Done</option>
        </select>
        <select
          value={projectFilter}
          onChange={(e) => setProjectFilter(e.target.value)}
          aria-label="Filter by project"
        >
          <option value="all">All projects</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </section>

      {loading && <p>Loading tasks…</p>}
      {error && <p role="alert">{error}</p>}

      <ul className="task-list">
        {visibleTasks.map((task) => (
          <li key={task.id} className={task.status === 'done' ? 'done' : ''}>
            <div className="task-main">
              <strong>{task.title}</strong>
              {task.description && <p>{task.description}</p>}
              <small>
                {projectName(task.projectId)} · {task.priority} priority
                {task.dueDate ? ` · due ${task.dueDate}` : ''}
                {task.tags.length ? ` · ${task.tags.join(', ')}` : ''}
              </small>
            </div>
            <select
              value={task.status}
              onChange={(e) => setStatus(task.id, e.target.value as Status)}
              aria-label={`Status for ${task.title}`}
            >
              <option value="todo">Todo</option>
              <option value="in-progress">In progress</option>
              <option value="done">Done</option>
            </select>
            <button type="button" onClick={() => deleteTask(task.id)}>
              Delete
            </button>
          </li>
        ))}
      </ul>

      {!loading && visibleTasks.length === 0 && (
        <p>No tasks match those filters.</p>
      )}
    </>
  )
}

export default TaskBoard
