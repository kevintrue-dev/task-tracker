import { createPool } from '../db.js'

const testDatabaseUrl =
  process.env.TEST_DATABASE_URL ??
  'postgres://tasktracker:tasktracker@localhost:5433/tasktracker_test'

const databaseName = new URL(testDatabaseUrl).pathname.slice(1)

if (!databaseName.endsWith('_test')) {
  throw new Error(
    `Refusing to run tests against "${databaseName}". The database name must end in _test.`,
  )
}

export const testPool = createPool(testDatabaseUrl)

export async function resetDatabase(): Promise<void> {
  await testPool.query('TRUNCATE tasks, users, sessions')
}

export async function createEmptyDatabase() {
  const name = `migrate_${crypto.randomUUID().replaceAll('-', '_')}_test`
  await testPool.query(`CREATE DATABASE ${name}`)

  const url = new URL(testDatabaseUrl)
  url.pathname = `/${name}`
  const pool = createPool(url.toString())

  // pool.end() can finish before its connections have fully closed, so
  // DROP DATABASE may still disconnect one. That is only expected here.
  let dropping = false
  pool.on('error', (error) => {
    if (!dropping) throw error
  })

  async function drop(): Promise<void> {
    dropping = true
    await pool.end()
    // FORCE disconnects anything still using this database.
    await testPool.query(`DROP DATABASE ${name} WITH (FORCE)`)
  }

  return { pool, drop }
}
