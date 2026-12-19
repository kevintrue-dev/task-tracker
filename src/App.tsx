import { useMemo, useState } from 'react'
import './App.css'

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

const seedTasks: Task[] = [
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

function App() {
  const [tasks, setTasks] = useState<Task[]>(seedTasks)
  const [title, setTitle] = useState('')
  const [projectId, setProjectId] = useState(projects[0].id)
  const [priority, setPriority] = useState<Priority>('medium')
  const [dueDate, setDueDate] = useState('')
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | Status>('all')
  const [projectFilter, setProjectFilter] = useState('all')

  const today = new Date().toISOString().slice(0, 10)

  const stats = useMemo(
    () => ({
      total: tasks.length,
      open: tasks.filter((t) => t.status !== 'done').length,
      overdue: tasks.filter(
        (t) => t.status !== 'done' && t.dueDate && t.dueDate < today,
      ).length,
      dueToday: tasks.filter(
        (t) => t.status !== 'done' && t.dueDate === today,
      ).length,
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

  function addTask(event: React.FormEvent) {
    event.preventDefault()
    const cleanTitle = title.trim()
    if (!cleanTitle) return
    setTasks((current) => [
      {
        id: crypto.randomUUID(),
        title: cleanTitle,
        description: '',
        status: 'todo',
        priority,
        projectId,
        dueDate,
        tags: [],
        createdAt: new Date().toISOString(),
        completedAt: null,
      },
      ...current,
    ])
    setTitle('')
    setDueDate('')
  }

  function setStatus(id: string, status: Status) {
    setTasks((current) =>
      current.map((t) =>
        t.id === id
          ? {
              ...t,
              status,
              completedAt:
                status === 'done' ? new Date().toISOString() : null,
            }
          : t,
      ),
    )
  }

  function deleteTask(id: string) {
    setTasks((current) => current.filter((t) => t.id !== id))
  }

  function projectName(id: string) {
    return projects.find((p) => p.id === id)?.name ?? 'Unknown'
  }

  return (
    <main className="app">
      <header>
        <h1>Task Tracker</h1>
        <p>React + TypeScript + Vite. API and Postgres come next.</p>
      </header>

      <section className="stats" aria-label="Task summary">
        <div><strong>{stats.total}</strong><span>Total</span></div>
        <div><strong>{stats.open}</strong><span>Open</span></div>
        <div><strong>{stats.dueToday}</strong><span>Due today</span></div>
        <div><strong>{stats.overdue}</strong><span>Overdue</span></div>
        <div><strong>{stats.done}</strong><span>Done</span></div>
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
            <option key={p.id} value={p.id}>{p.name}</option>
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
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>
      </section>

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

      {visibleTasks.length === 0 && <p>No tasks match those filters.</p>}
    </main>
  )
}

export default App
