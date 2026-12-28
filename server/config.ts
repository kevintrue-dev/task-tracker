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
