import type { BasicAuthCredentials } from './basicAuth.js'

export function getBasicAuthCredentials(
  env: NodeJS.ProcessEnv = process.env,
): BasicAuthCredentials | undefined {
  const username = env.BASIC_AUTH_USERNAME
  const password = env.BASIC_AUTH_PASSWORD

  if (username && password) {
    return { username, password }
  }

  if (username || password) {
    throw new Error(
      'BASIC_AUTH_USERNAME and BASIC_AUTH_PASSWORD must be set together',
    )
  }

  if (env.NODE_ENV === 'production') {
    throw new Error(
      'BASIC_AUTH_USERNAME and BASIC_AUTH_PASSWORD are required in production',
    )
  }

  return undefined
}

export type RegistrationMode = 'open' | 'closed'

export function getRegistrationMode(
  env: NodeJS.ProcessEnv = process.env,
): RegistrationMode {
  const mode = env.REGISTRATION_MODE

  if (mode === undefined) return 'closed'
  if (mode === 'open' || mode === 'closed') return mode

  if (mode === 'invite') {
    throw new Error(
      'REGISTRATION_MODE=invite is not implemented; use open or closed',
    )
  }
  throw new Error('REGISTRATION_MODE must be open or closed')
}
