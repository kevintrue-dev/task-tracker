import type { AuthUser } from '../session.js'
import { testPool } from './testDb.js'

export async function createTestUser(username = 'kevin'): Promise<AuthUser> {
  const id = crypto.randomUUID()
  await testPool.query(
    `INSERT INTO users (id, username, password_hash)
     VALUES ($1, $2, 'not-a-real-hash')`,
    [id, username],
  )
  return { id, username }
}
