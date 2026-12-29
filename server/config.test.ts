import { describe, expect, it } from 'vitest'
import {
  getBasicAuthCredentials,
  getRegistrationMode,
  getTrustProxyHops,
} from './config.js'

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

describe('getRegistrationMode', () => {
  it('is closed when the variable is not set', () => {
    expect(getRegistrationMode({})).toBe('closed')
  })

  it.each(['open', 'closed'])('accepts %s', (mode) => {
    expect(getRegistrationMode({ REGISTRATION_MODE: mode })).toBe(mode)
  })

  it('says that invite is not implemented', () => {
    expect(() => getRegistrationMode({ REGISTRATION_MODE: 'invite' })).toThrow(
      'REGISTRATION_MODE=invite is not implemented; use open or closed',
    )
  })

  it.each(['', 'Open', 'yes'])('rejects %j', (mode) => {
    expect(() => getRegistrationMode({ REGISTRATION_MODE: mode })).toThrow(
      'REGISTRATION_MODE must be open or closed',
    )
  })
})

describe('getTrustProxyHops', () => {
  it('trusts no proxies when the variable is not set', () => {
    expect(getTrustProxyHops({})).toBe(0)
  })

  it.each([
    ['0', 0],
    ['2', 2],
  ])('reads %j as %i', (value, expected) => {
    expect(getTrustProxyHops({ TRUST_PROXY_HOPS: value })).toBe(expected)
  })

  it.each(['', 'true', '-1', '1.5', '10'])('rejects %j', (value) => {
    expect(() => getTrustProxyHops({ TRUST_PROXY_HOPS: value })).toThrow(
      'TRUST_PROXY_HOPS must be a whole number from 0 to 9',
    )
  })
})
