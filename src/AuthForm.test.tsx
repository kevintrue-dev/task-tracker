import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AuthForm from './AuthForm'

const user = { id: '1', username: 'kevin' }
const password = 'correct horse battery staple'
const fetchMock = vi.fn<typeof fetch>()
const onSignedIn = vi.fn()

beforeEach(() => {
  fetchMock.mockReset()
  onSignedIn.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

// Each call prepares the answer to the next request.
function reply(status: number, body: object) {
  fetchMock.mockResolvedValueOnce(
    new Response(JSON.stringify(body), { status }),
  )
}

function fillIn(username: string, typedPassword: string) {
  fireEvent.change(screen.getByLabelText('Username'), {
    target: { value: username },
  })
  fireEvent.change(screen.getByLabelText('Password'), {
    target: { value: typedPassword },
  })
}

function pressSignIn() {
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
}

describe('AuthForm sign in', () => {
  it('sends the login and hands over the user', async () => {
    reply(200, { user })
    render(<AuthForm onSignedIn={onSignedIn} />)

    fillIn(' kevin ', password)
    pressSignIn()

    await waitFor(() => expect(onSignedIn).toHaveBeenCalledWith(user))
    const [path, options] = fetchMock.mock.calls[0]
    expect(path).toBe('/api/auth/login')
    expect(options?.body).toBe(JSON.stringify({ username: 'kevin', password }))
  })

  it('shows a wrong password and moves the cursor back to it', async () => {
    reply(401, { error: 'invalid username or password' })
    render(<AuthForm onSignedIn={onSignedIn} />)

    fillIn('kevin', 'wrong password here')
    pressSignIn()

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'invalid username or password',
    )
    expect(screen.getByLabelText('Password')).toHaveFocus()
    expect(screen.getByLabelText('Username')).toHaveValue('kevin')
    expect(onSignedIn).not.toHaveBeenCalled()
  })

  it('clears the old error when trying again', async () => {
    reply(401, { error: 'invalid username or password' })
    render(<AuthForm onSignedIn={onSignedIn} />)
    fillIn('kevin', 'wrong password here')
    pressSignIn()
    await screen.findByRole('alert')

    reply(200, { user })
    fillIn('kevin', password)
    pressSignIn()

    await waitFor(() => expect(onSignedIn).toHaveBeenCalledWith(user))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('explains when the server cannot be reached', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    render(<AuthForm onSignedIn={onSignedIn} />)

    fillIn('kevin', password)
    pressSignIn()

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not reach the server.',
    )
  })

  it('sends only one request for a double-click', () => {
    fetchMock.mockReturnValueOnce(new Promise(() => {})) // never answers
    render(<AuthForm onSignedIn={onSignedIn} />)
    fillIn('kevin', password)
    const button = screen.getByRole('button', { name: 'Sign in' })

    fireEvent.click(button)
    fireEvent.click(button)

    expect(fetchMock).toHaveBeenCalledOnce()
    expect(button).toBeDisabled()
    expect(button).toHaveTextContent('Signing in…')
  })

  it('hides the password unless asked to show it', () => {
    render(<AuthForm onSignedIn={onSignedIn} />)
    const passwordInput = screen.getByLabelText('Password')
    const checkbox = screen.getByLabelText('Show password')
    expect(passwordInput).toHaveAttribute('type', 'password')

    fireEvent.click(checkbox)
    expect(passwordInput).toHaveAttribute('type', 'text')

    fireEvent.click(checkbox)
    expect(passwordInput).toHaveAttribute('type', 'password')
  })

  it('tells password managers what each field is', () => {
    render(<AuthForm onSignedIn={onSignedIn} />)

    expect(screen.getByLabelText('Username')).toHaveAttribute(
      'autocomplete',
      'username',
    )
    expect(screen.getByLabelText('Password')).toHaveAttribute(
      'autocomplete',
      'current-password',
    )
  })
})
