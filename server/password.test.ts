import { argon2 } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getDummyHash, hashPassword, verifyPassword } from './password.js'

// The real functions still run, but the tests can count calls to them.
vi.mock('node:crypto', { spy: true })

const password = 'correct horse battery staple'
const salt = 'A'.repeat(22)
const hash = 'A'.repeat(43)

beforeEach(() => {
  vi.clearAllMocks()
})

describe('hashPassword', () => {
  it('stores the settings, salt and hash but not the password', async () => {
    const stored = await hashPassword(password)

    expect(stored).toMatch(
      /^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/,
    )
    expect(stored).not.toContain(password)
  })

  it('gives the same password a different hash each time', async () => {
    const first = await hashPassword(password)
    const second = await hashPassword(password)

    expect(second).not.toBe(first)
  })
})

describe('verifyPassword', () => {
  it('accepts the correct password', async () => {
    const stored = await hashPassword(password)

    expect(await verifyPassword(password, stored)).toBe(true)
  })

  it.each(['wrong password here', `${password} `, password.toUpperCase(), ''])(
    'rejects the wrong password %j',
    async (wrongPassword) => {
      const stored = await hashPassword(password)

      expect(await verifyPassword(wrongPassword, stored)).toBe(false)
    },
  )

  it('treats both ways of typing an accented letter as the same', async () => {
    const stored = await hashPassword('caf\u00e9 au lait please')

    expect(await verifyPassword('cafe\u0301 au lait please', stored)).toBe(true)
  })

  it.each([
    ['algorithm', `$argon2i$v=19$m=19456,t=2,p=1$${salt}$${hash}`],
    ['version', `$argon2id$v=16$m=19456,t=2,p=1$${salt}$${hash}`],
    ['memory', `$argon2id$v=19$m=4194304,t=2,p=1$${salt}$${hash}`],
    ['passes', `$argon2id$v=19$m=19456,t=9999,p=1$${salt}$${hash}`],
    ['parallelism', `$argon2id$v=19$m=19456,t=2,p=64$${salt}$${hash}`],
    ['salt length', `$argon2id$v=19$m=19456,t=2,p=1$${salt}A$${hash}`],
    ['hash length', `$argon2id$v=19$m=19456,t=2,p=1$${salt}$${hash}A`],
    ['ending', `$argon2id$v=19$m=19456,t=2,p=1$${salt}$${hash}\n`],
    ['format', 'not-a-real-hash'],
  ])('rejects a stored hash with a bad %s', async (_name, stored) => {
    const logError = vi.spyOn(console, 'error').mockImplementation(() => {})

    expect(await verifyPassword(password, stored)).toBe(false)
    expect(argon2).not.toHaveBeenCalled()
    expect(logError).toHaveBeenCalledOnce()
    expect(logError.mock.calls[0].join(' ')).not.toContain(stored)
  })
})

describe('getDummyHash', () => {
  it('creates one usable hash and shares it', async () => {
    const [first, second] = await Promise.all([getDummyHash(), getDummyHash()])

    expect(second).toBe(first)
    expect(argon2).toHaveBeenCalledOnce()

    expect(await verifyPassword(password, first)).toBe(false)
    expect(argon2).toHaveBeenCalledTimes(2)
  })
})
