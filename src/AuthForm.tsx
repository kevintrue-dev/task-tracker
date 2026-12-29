import { useRef, useState } from 'react'
import { ApiError, login, register, type AuthUser } from './api'

interface AuthFormProps {
  onSignedIn: (user: AuthUser) => void
  // Shown when the form opens, such as "Your session expired."
  notice?: string
}

function AuthForm({ onSignedIn, notice = '' }: AuthFormProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState(notice)
  const [sending, setSending] = useState(false)
  const usernameInput = useRef<HTMLInputElement>(null)
  const passwordInput = useRef<HTMLInputElement>(null)

  const isRegister = mode === 'register'
  const title = isRegister ? 'Create an account' : 'Sign in'

  function switchMode() {
    setMode(isRegister ? 'login' : 'register')
    setPassword('')
    setShowPassword(false)
    setError('')
    usernameInput.current?.focus()
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    // Read from the page itself, because a bot may skip React's events.
    const website = String(
      new FormData(event.currentTarget).get('website') ?? '',
    )
    const credentials = { username: username.trim(), password }
    setSending(true)
    setError('')

    try {
      onSignedIn(
        isRegister
          ? await register({ ...credentials, website })
          : await login(credentials),
      )
    } catch (error) {
      const message =
        error instanceof ApiError
          ? error.message
          : 'Something went wrong. Please try again.'
      setError(message)
      setSending(false)

      // The server's messages about the username start with that word.
      const field = message.startsWith('username')
        ? usernameInput
        : passwordInput
      field.current?.focus()
    }
  }

  return (
    <form className="auth-form" onSubmit={submit} aria-labelledby="auth-title">
      <h2 id="auth-title">{title}</h2>

      <label htmlFor="username">Username</label>
      <input
        id="username"
        name="username"
        value={username}
        onChange={(e) => setUsername(e.target.value)}
        autoComplete="username"
        autoCapitalize="none"
        spellCheck={false}
        aria-describedby={isRegister ? 'username-hint' : undefined}
        ref={usernameInput}
        autoFocus={notice !== ''}
        required
      />
      {isRegister && (
        <small id="username-hint">3-30 letters, numbers, - or _</small>
      )}

      <label htmlFor="password">Password</label>
      <input
        id="password"
        name="password"
        type={showPassword ? 'text' : 'password'}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        autoComplete={isRegister ? 'new-password' : 'current-password'}
        aria-describedby={isRegister ? 'password-hint' : undefined}
        ref={passwordInput}
        required
      />
      {isRegister && (
        <small id="password-hint">
          At least 12 characters. It can't be reset, so save it somewhere safe.
        </small>
      )}

      <label className="show-password">
        <input
          type="checkbox"
          checked={showPassword}
          onChange={(e) => setShowPassword(e.target.checked)}
        />
        Show password
      </label>

      {/* People never see this field. Bots that fill in everything do. */}
      {isRegister && (
        <div className="website-field" aria-hidden="true">
          <label htmlFor="website">Website</label>
          <input id="website" name="website" tabIndex={-1} autoComplete="off" />
        </div>
      )}

      {error && <p role="alert">{error}</p>}

      <button type="submit" disabled={sending}>
        {sending ? 'Please wait…' : title}
      </button>
      <button
        type="button"
        className="switch-mode"
        onClick={switchMode}
        disabled={sending}
      >
        {isRegister
          ? 'Already have an account? Sign in'
          : 'New here? Create an account'}
      </button>
    </form>
  )
}

export default AuthForm
