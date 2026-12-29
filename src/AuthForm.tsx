import { useRef, useState } from 'react'
import { ApiError, login, type AuthUser } from './api'

interface AuthFormProps {
  onSignedIn: (user: AuthUser) => void
}

function AuthForm({ onSignedIn }: AuthFormProps) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const passwordInput = useRef<HTMLInputElement>(null)

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setSending(true)
    setError('')

    try {
      onSignedIn(await login({ username: username.trim(), password }))
    } catch (error) {
      setError(
        error instanceof ApiError
          ? error.message
          : 'Something went wrong. Please try again.',
      )
      setSending(false)
      passwordInput.current?.focus()
    }
  }

  return (
    <form className="auth-form" onSubmit={submit} aria-labelledby="auth-title">
      <h2 id="auth-title">Sign in</h2>

      <label htmlFor="username">Username</label>
      <input
        id="username"
        name="username"
        value={username}
        onChange={(e) => setUsername(e.target.value)}
        autoComplete="username"
        autoCapitalize="none"
        spellCheck={false}
        required
      />

      <label htmlFor="password">Password</label>
      <input
        id="password"
        name="password"
        type={showPassword ? 'text' : 'password'}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        autoComplete="current-password"
        ref={passwordInput}
        required
      />

      <label className="show-password">
        <input
          type="checkbox"
          checked={showPassword}
          onChange={(e) => setShowPassword(e.target.checked)}
        />
        Show password
      </label>

      {error && <p role="alert">{error}</p>}

      <button type="submit" disabled={sending}>
        {sending ? 'Signing in…' : 'Sign in'}
      </button>
    </form>
  )
}

export default AuthForm
