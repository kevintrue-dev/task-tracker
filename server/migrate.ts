import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type pg from 'pg'

export const migrationsPath = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'migrations',
)

// Any fixed number works, as long as every runner uses the same one.
const migrationLockId = 727001

interface Migration {
  name: string
  sql: string
  checksum: string
}

async function loadMigrations(directory: string): Promise<Migration[]> {
  const files = await readdir(directory)
  const names = files.filter((name) => name.endsWith('.sql')).sort()

  if (names.length === 0) {
    throw new Error(`No migrations found in ${directory}`)
  }

  return Promise.all(
    names.map(async (name) => {
      if (!/^\d{4}_[a-z0-9_]+\.sql$/.test(name)) {
        throw new Error(`Bad migration file name: ${name}`)
      }

      const text = await readFile(path.join(directory, name), 'utf8')
      const sql = text.replaceAll('\r\n', '\n')
      const checksum = createHash('sha256').update(sql).digest('hex')

      return { name, sql, checksum }
    }),
  )
}

async function findPending(
  client: pg.PoolClient,
  migrations: Migration[],
): Promise<Migration[]> {
  const { rows: applied } = await client.query<{
    name: string
    checksum: string
  }>('SELECT name, checksum FROM schema_migrations ORDER BY name')

  for (const row of applied) {
    const migration = migrations.find((m) => m.name === row.name)

    if (!migration) {
      throw new Error(`Applied migration ${row.name} has no matching file`)
    }
    if (migration.checksum !== row.checksum) {
      throw new Error(`Applied migration ${row.name} was edited`)
    }
  }

  const appliedNames = new Set(applied.map((row) => row.name))
  return migrations.filter((m) => !appliedNames.has(m.name))
}

export async function runMigrations(
  pool: pg.Pool,
  directory = migrationsPath,
): Promise<string[]> {
  const migrations = await loadMigrations(directory)
  const client = await pool.connect()

  try {
    await client.query('SELECT pg_advisory_lock($1)', [migrationLockId])
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name TEXT PRIMARY KEY,
        checksum TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `)

    const pending = await findPending(client, migrations)

    for (const migration of pending) {
      try {
        await client.query('BEGIN')
        await client.query(migration.sql)
        await client.query(
          'INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)',
          [migration.name, migration.checksum],
        )
        await client.query('COMMIT')
      } catch (error) {
        // If ROLLBACK also fails, still report the original error.
        await client.query('ROLLBACK').catch(() => {})
        throw new Error(`${migration.name} failed and was rolled back`, {
          cause: error,
        })
      }
    }

    return pending.map((m) => m.name)
  } finally {
    // true closes this connection, which also releases the lock.
    client.release(true)
  }
}

export async function getPendingMigrations(
  pool: pg.Pool,
  directory = migrationsPath,
): Promise<string[]> {
  const names = (await loadMigrations(directory)).map((m) => m.name)

  const { rows } = await pool.query<{ exists: boolean }>(
    `SELECT to_regclass('schema_migrations') IS NOT NULL AS "exists"`,
  )
  if (!rows[0].exists) return names

  const { rows: applied } = await pool.query<{ name: string }>(
    'SELECT name FROM schema_migrations',
  )
  const appliedNames = new Set(applied.map((row) => row.name))
  return names.filter((name) => !appliedNames.has(name))
}
