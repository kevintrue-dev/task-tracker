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
    expect(button).toHaveTextContent('Please wait…')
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

describe('AuthForm sign up', () => {
  function openSignUp() {
    render(<AuthForm onSignedIn={onSignedIn} />)
    fireEvent.click(
      screen.getByRole('button', { name: 'New here? Create an account' }),
    )
  }

  function pressCreate() {
    fireEvent.click(screen.getByRole('button', { name: 'Create an account' }))
  }

  it('creates the account and hands over the user', async () => {
    reply(201, { user })
    openSignUp()

    fillIn('kevin', password)
    pressCreate()

    await waitFor(() => expect(onSignedIn).toHaveBeenCalledWith(user))
    const [path, options] = fetchMock.mock.calls[0]
    expect(path).toBe('/api/auth/register')
    expect(options?.body).toBe(
      JSON.stringify({ username: 'kevin', password, website: '' }),
    )
  })

  it('sends the hidden field when a bot fills it in', async () => {
    reply(400, { error: 'registration failed' })
    openSignUp()
    fillIn('spam-bot', password)

    // Bots often set the value directly, without any typing events.
    const website = screen.getByLabelText<HTMLInputElement>('Website')
    website.value = 'spam.example'
    pressCreate()

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'registration failed',
    )
    const body = String(fetchMock.mock.calls[0][1]?.body)
    expect(JSON.parse(body)).toMatchObject({ website: 'spam.example' })
  })

  it('keeps the hidden field away from people', () => {
    openSignUp()

    expect(screen.getByLabelText('Website')).toHaveAttribute('tabindex', '-1')
    // Searching by role ignores anything hidden from screen readers.
    expect(screen.queryByRole('textbox', { name: 'Website' })).toBeNull()

    fireEvent.click(
      screen.getByRole('button', { name: 'Already have an account? Sign in' }),
    )
    expect(screen.queryByLabelText('Website')).toBeNull()
  })

  it.each([
    [409, 'username is taken', 'Username'],
    [400, 'username must be 3-30 letters', 'Username'],
    [400, 'password must be 12-128 characters', 'Password'],
    [403, 'registration is closed', 'Password'],
  ])('shows %i "%s" and focuses %s', async (status, error, field) => {
    reply(status, { error })
    openSignUp()

    fillIn('kevin', password)
    pressCreate()

    expect(await screen.findByRole('alert')).toHaveTextContent(error)
    expect(screen.getByLabelText(field)).toHaveFocus()
    expect(onSignedIn).not.toHaveBeenCalled()
  })

  it('starts fresh when switching, but keeps the username', async () => {
    reply(401, { error: 'invalid username or password' })
    render(<AuthForm onSignedIn={onSignedIn} />)
    fillIn('kevin', password)
    fireEvent.click(screen.getByLabelText('Show password'))
    pressSignIn()
    await screen.findByRole('alert')

    fireEvent.click(
      screen.getByRole('button', { name: 'New here? Create an account' }),
    )

    expect(
      screen.getByRole('heading', { name: 'Create an account' }),
    ).toBeInTheDocument()
    expect(screen.getByLabelText('Username')).toHaveValue('kevin')
    expect(screen.getByLabelText('Username')).toHaveFocus()
    expect(screen.getByLabelText('Password')).toHaveValue('')
    expect(screen.getByLabelText('Password')).toHaveAttribute(
      'type',
      'password',
    )
    expect(screen.getByLabelText('Show password')).not.toBeChecked()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('explains the rules and asks for a new password', () => {
    openSignUp()

    expect(screen.getByLabelText('Username')).toHaveAccessibleDescription(
      '3-30 letters, numbers, - or _',
    )
    const passwordInput = screen.getByLabelText('Password')
    expect(passwordInput).toHaveAccessibleDescription(/At least 12 characters/)
    expect(passwordInput).toHaveAttribute('autocomplete', 'new-password')
  })
})

describe('AuthForm notice', () => {
  const notice = 'Your session expired. Please sign in again.'

  it('opens with the notice and focuses the username', () => {
    render(<AuthForm onSignedIn={onSignedIn} notice={notice} />)

    expect(screen.getByRole('alert')).toHaveTextContent(notice)
    expect(screen.getByLabelText('Username')).toHaveFocus()
  })

  it('replaces the notice when signing in fails', async () => {
    reply(401, { error: 'invalid username or password' })
    render(<AuthForm onSignedIn={onSignedIn} notice={notice} />)

    fillIn('kevin', password)
    pressSignIn()

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'invalid username or password',
    )
    expect(screen.queryByText(notice)).not.toBeInTheDocument()
  })
})
