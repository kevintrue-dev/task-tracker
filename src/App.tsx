import { useEffect, useState } from 'react'
import { getCurrentUser, type AuthUser } from './api'
import AuthForm from './AuthForm'
import TaskBoard from './TaskBoard'
import './App.css'

type Session =
  | { status: 'checking' }
  | { status: 'unreachable' }
  | { status: 'signed-out' }
  | { status: 'signed-in'; user: AuthUser }

function App() {
  const [session, setSession] = useState<Session>({ status: 'checking' })
  const [attempt, setAttempt] = useState(1)

  useEffect(() => {
    // Set when this check is replaced, so its late answer changes nothing.
    let ignore = false

    getCurrentUser()
      .then((user) => {
        if (ignore) return
        setSession(
          user ? { status: 'signed-in', user } : { status: 'signed-out' },
        )
      })
      .catch(() => {
        if (!ignore) setSession({ status: 'unreachable' })
      })

    return () => {
      ignore = true
    }
  }, [attempt])

  function tryAgain() {
    setSession({ status: 'checking' })
    setAttempt(attempt + 1)
  }

  return (
    <main className="app">
      <header>
        <h1>Task Tracker</h1>
        <p>React + TypeScript + Vite, with an Express API and Postgres.</p>
      </header>

      {session.status === 'checking' && <p role="status">Loading…</p>}

      {session.status === 'unreachable' && (
        <>
          <p role="alert">Could not check whether you are signed in.</p>
          <button type="button" onClick={tryAgain}>
            Try again
          </button>
        </>
      )}

      {session.status === 'signed-out' && (
        <AuthForm
          onSignedIn={(user) => setSession({ status: 'signed-in', user })}
        />
      )}

      {session.status === 'signed-in' && (
        <>
          <p>
            Signed in as <strong>{session.user.username}</strong>
          </p>
          {/* The key gives each user a fresh board. */}
          <TaskBoard key={session.user.id} />
        </>
      )}
    </main>
  )
}

export default App
