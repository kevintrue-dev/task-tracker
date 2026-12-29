import { useCallback, useEffect, useState } from 'react'
import { getCurrentUser, logout, type AuthUser } from './api'
import AuthForm from './AuthForm'
import TaskBoard from './TaskBoard'
import './App.css'

type Session =
  | { status: 'checking' }
  | { status: 'unreachable' }
  | { status: 'signed-out'; notice?: string }
  | { status: 'signed-in'; user: AuthUser }

function App() {
  const [session, setSession] = useState<Session>({ status: 'checking' })
  const [attempt, setAttempt] = useState(1)
  const [signingOut, setSigningOut] = useState(false)
  const [signOutError, setSignOutError] = useState('')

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

  async function signOut() {
    setSigningOut(true)
    setSignOutError('')
    try {
      await logout()
      setSession({ status: 'signed-out' })
    } catch {
      setSignOutError('Could not sign out. Please try again.')
    } finally {
      setSigningOut(false)
    }
  }

  function signedIn(user: AuthUser) {
    setSignOutError('')
    setSession({ status: 'signed-in', user })
  }

  const expireSession = useCallback(
    (notice: string) => {
      // A late answer from an earlier session must not end this one.
      setSession((current) =>
        current === session ? { status: 'signed-out', notice } : current,
      )
    },
    [session],
  )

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
        <AuthForm onSignedIn={signedIn} notice={session.notice} />
      )}

      {session.status === 'signed-in' && (
        <>
          <div className="session-bar">
            <p>
              Signed in as <strong>{session.user.username}</strong>
            </p>
            <button type="button" onClick={signOut} disabled={signingOut}>
              Sign out
            </button>
          </div>
          {signOutError && <p role="alert">{signOutError}</p>}

          {/* The key gives each user a fresh board. */}
          <TaskBoard key={session.user.id} onSessionExpired={expireSession} />
        </>
      )}
    </main>
  )
}

export default App
