// Keep this the same as users_username_check in migration 0003.
const usernamePattern = /^[a-z0-9][a-z0-9_-]{2,29}$/

const minPasswordLength = 12
const maxPasswordLength = 128

// Returns the lowercase username, or undefined if it breaks the rules.
export function parseUsername(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined

  const username = value.toLowerCase()
  return usernamePattern.test(username) ? username : undefined
}

export function isValidPassword(value: unknown): value is string {
  if (typeof value !== 'string') return false

  // Spreading counts an emoji as one character; .length would count two.
  const length = [...value].length
  return length >= minPasswordLength && length <= maxPasswordLength
}
