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
  await testPool.query('TRUNCATE tasks')
}