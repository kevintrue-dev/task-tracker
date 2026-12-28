import { describe, expect, it } from 'vitest'
import { getBasicAuthCredentials } from './config.js'

describe('getBasicAuthCredentials', () => {
  it('returns credentials when both variables are set', () => {
    expect(
      getBasicAuthCredentials({
        BASIC_AUTH_USERNAME: 'kevin',
        BASIC_AUTH_PASSWORD: 'correct horse battery staple',
      }),
    ).toEqual({
      username: 'kevin',
      password: 'correct horse battery staple',
    })
  })

  it('returns undefined locally when neither variable is set', () => {
    expect(getBasicAuthCredentials({})).toBeUndefined()
  })

  it('throws in production when neither variable is set', () => {
    expect(() => getBasicAuthCredentials({ NODE_ENV: 'production' })).toThrow(
      'BASIC_AUTH_USERNAME and BASIC_AUTH_PASSWORD are required in production',
    )
  })

  it('throws when only the username is set', () => {
    expect(() =>
      getBasicAuthCredentials({ BASIC_AUTH_USERNAME: 'kevin' }),
    ).toThrow(
      'BASIC_AUTH_USERNAME and BASIC_AUTH_PASSWORD must be set together',
    )
  })

  it('throws when only the password is set', () => {
    expect(() =>
      getBasicAuthCredentials({ BASIC_AUTH_PASSWORD: 'secret' }),
    ).toThrow(
      'BASIC_AUTH_USERNAME and BASIC_AUTH_PASSWORD must be set together',
    )
  })
})
