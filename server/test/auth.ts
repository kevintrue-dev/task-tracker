import type { AuthUser } from '../session.js'
import { testPool } from './testDb.js'

export async function createTestUser(
  username = 'kevin',
  passwordHash = 'not-a-real-hash',
): Promise<AuthUser> {
  const id = crypto.randomUUID()
  await testPool.query(
    `INSERT INTO users (id, username, password_hash)
     VALUES ($1, $2, $3)`,
    [id, username, passwordHash],
  )
  return { id, username }
}
