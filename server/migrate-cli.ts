import { createPool, getDatabaseUrl } from './db.js'
import { runMigrations } from './migrate.js'

const databaseUrl = getDatabaseUrl()

// Node's own error for a bad URL would print the password.
if (!URL.canParse(databaseUrl)) {
  throw new Error('DATABASE_URL is not a valid URL')
}

const { hostname, port, pathname } = new URL(databaseUrl)
console.log(
  `Migrating host ${hostname}, port ${port || '5432'}, database ${pathname.slice(1)}`,
)

const pool = createPool(databaseUrl)

try {
  const applied = await runMigrations(pool)
  for (const name of applied) console.log(`Applied ${name}`)
  if (applied.length === 0) console.log('Database is up to date')
} catch (error) {
  console.error('Migration failed:', error)
  process.exitCode = 1
} finally {
  await pool.end()
}