import type { Express } from 'express'
import request from 'supertest'
import { createSession, type AuthUser } from '../session.js'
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

// Sends a real session cookie with every request, so tests pass through
// the same requireAuth check as real users.
export async function createSignedInAgent(app: Express, username?: string) {
  const user = await createTestUser(username)
  const token = await createSession(testPool, user.id)

  const agent = request.agent(app)
  agent.set('Cookie', `session=${token}`)
  return agent
}
