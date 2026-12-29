import { createHash } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from './migrate.js'
import {
  createSession,
  deleteExpiredSessions,
  deleteSession,
  findSessionUser,
} from './session.js'
import { createTestUser } from './test/auth.js'
import { resetDatabase, testPool } from './test/testDb.js'

beforeAll(async () => {
  await runMigrations(testPool)
})

beforeEach(async () => {
  await resetDatabase()
})

afterAll(async () => {
  await testPool.end()
})

describe('createSession', () => {
  it('stores the hash of the token, not the token', async () => {
    const user = await createTestUser()
    const token = await createSession(testPool, user.id)

    const { rows } = await testPool.query('SELECT token_hash FROM sessions')
    expect(rows).toEqual([
      { token_hash: createHash('sha256').update(token).digest() },
    ])
  })

  it('creates a different 43-character token each time', async () => {
    const user = await createTestUser()
    const first = await createSession(testPool, user.id)
    const second = await createSession(testPool, user.id)

    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(second).not.toBe(first)
  })

  it('lasts seven days', async () => {
    const user = await createTestUser()
    await createSession(testPool, user.id)

    const { rows } = await testPool.query(
      `SELECT expires_at - created_at = interval '7 days' AS "sevenDays"
       FROM sessions`,
    )
    expect(rows).toEqual([{ sevenDays: true }])
  })
})

describe('findSessionUser', () => {
  it('returns the user who owns the session', async () => {
    const kevin = await createTestUser('kevin')
    const other = await createTestUser('other')
    const token = await createSession(testPool, kevin.id)
    await createSession(testPool, other.id)

    expect(await findSessionUser(testPool, token)).toEqual(kevin)
  })

  it('returns undefined for an unknown token', async () => {
    expect(await findSessionUser(testPool, 'unknown')).toBeUndefined()
  })

  it('returns undefined for an expired session', async () => {
    const user = await createTestUser()
    const token = await createSession(testPool, user.id)
    await testPool.query(
      `UPDATE sessions
       SET created_at = now() - interval '8 days',
           expires_at = now() - interval '1 day'`,
    )

    expect(await findSessionUser(testPool, token)).toBeUndefined()
  })
})

describe('deleteSession', () => {
  it('deletes only the matching session', async () => {
    const user = await createTestUser()
    const phone = await createSession(testPool, user.id)
    const laptop = await createSession(testPool, user.id)

    await deleteSession(testPool, phone)

    expect(await findSessionUser(testPool, phone)).toBeUndefined()
    expect(await findSessionUser(testPool, laptop)).toEqual(user)
  })

  it('does nothing for an unknown token', async () => {
    const user = await createTestUser()
    const token = await createSession(testPool, user.id)

    await deleteSession(testPool, 'unknown')

    expect(await findSessionUser(testPool, token)).toEqual(user)
  })
})

describe('deleteExpiredSessions', () => {
  it('deletes expired sessions and keeps valid ones', async () => {
    const user = await createTestUser()
    await createSession(testPool, user.id)
    await testPool.query(
      `UPDATE sessions
       SET created_at = now() - interval '8 days',
           expires_at = now() - interval '1 day'`,
    )
    const validToken = await createSession(testPool, user.id)

    await deleteExpiredSessions(testPool)

    const { rows } = await testPool.query('SELECT token_hash FROM sessions')
    expect(rows).toHaveLength(1)
    expect(await findSessionUser(testPool, validToken)).toEqual(user)
  })
})
