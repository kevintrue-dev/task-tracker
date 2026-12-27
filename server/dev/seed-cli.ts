import { createPool, getDatabaseUrl } from '../db.js'
import { seedIfEmpty } from './seed.js'

const databaseUrl = getDatabaseUrl()

// Node's own error for a bad URL would print the password.
if (!URL.canParse(databaseUrl)) {
  throw new Error('DATABASE_URL is not a valid URL')
}

const { hostname } = new URL(databaseUrl)
if (hostname !== 'localhost' && hostname !== '127.0.0.1') {
  throw new Error(`Refusing to add sample tasks to ${hostname}`)
}

const pool = createPool(databaseUrl)

try {
  await seedIfEmpty(pool)
  console.log('Done. Sample tasks are added only when there are no tasks.')
} catch (error) {
  console.error('Seeding failed:', error)
  process.exitCode = 1
} finally {
  await pool.end()
}