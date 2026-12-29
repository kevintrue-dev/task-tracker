import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getPendingMigrations, runMigrations } from './migrate.js'
import { createEmptyDatabase, testPool } from './test/testDb.js'

const allMigrations = [
  '0001_create_tasks.sql',
  '0002_add_task_checks.sql',
  '0003_create_users_and_sessions.sql',
]
let database: Awaited<ReturnType<typeof createEmptyDatabase>>

beforeEach(async () => {
  database = await createEmptyDatabase()
})

afterEach(async () => {
  await database.drop()
})

afterAll(async () => {
  await testPool.end()
})

// The table exactly as createSchema made it before migrations existed.
async function createOldTasksTable(): Promise<void> {
  await database.pool.query(`
    CREATE TABLE tasks (
      id UUID PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'todo',
      priority TEXT NOT NULL DEFAULT 'medium',
      project_id TEXT NOT NULL DEFAULT 'personal',
      due_date TEXT NOT NULL DEFAULT '',
      tags TEXT[] NOT NULL DEFAULT '{}',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      completed_at TIMESTAMPTZ
    )
  `)
}

describe('runMigrations', () => {
  it('applies every migration to an empty database', async () => {
    const applied = await runMigrations(database.pool)

    expect(applied).toEqual(allMigrations)

    const records = await database.pool.query(
      'SELECT name FROM schema_migrations ORDER BY name',
    )
    expect(records.rows.map((row) => row.name)).toEqual(applied)

    const tasks = await database.pool.query('SELECT * FROM tasks')
    expect(tasks.rows).toEqual([])
  })

  it('applies nothing the second time', async () => {
    await runMigrations(database.pool)
    const before = await database.pool.query('SELECT * FROM schema_migrations')

    const applied = await runMigrations(database.pool)

    expect(applied).toEqual([])
    const after = await database.pool.query('SELECT * FROM schema_migrations')
    expect(after.rows).toEqual(before.rows)
  })

  it('keeps existing tasks in a database without migration records', async () => {
    await createOldTasksTable()
    await database.pool.query(
      `INSERT INTO tasks (id, title, status, priority, tags)
       VALUES ($1, 'My real task', 'in-progress', 'high', '{docker}')`,
      [crypto.randomUUID()],
    )
    const before = await database.pool.query('SELECT * FROM tasks')

    const applied = await runMigrations(database.pool)

    expect(applied).toEqual(allMigrations)
    const after = await database.pool.query('SELECT * FROM tasks')
    expect(after.rows).toHaveLength(1)
    expect(after.rows).toEqual(before.rows)
  })
})

describe('migration safety', () => {
  let directory: string

  beforeEach(async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'migrations-'))
  })

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true })
  })

  async function writeMigration(name: string, sql: string): Promise<void> {
    await writeFile(path.join(directory, name), sql)
  }

  async function tableExists(name: string): Promise<boolean> {
    const { rows } = await database.pool.query(
      'SELECT to_regclass($1) IS NOT NULL AS "exists"',
      [name],
    )
    return rows[0].exists
  }

  it('undoes a migration that fails halfway, then accepts the fix', async () => {
    await writeMigration('0001_apples.sql', 'CREATE TABLE apples (id INT);')
    await writeMigration(
      '0002_pears.sql',
      'CREATE TABLE pears (id INT); SELECT * FROM missing_table;',
    )

    await expect(runMigrations(database.pool, directory)).rejects.toThrow(
      '0002_pears.sql failed and was rolled back',
    )
    expect(await tableExists('apples')).toBe(true)
    expect(await tableExists('pears')).toBe(false)

    await writeMigration('0002_pears.sql', 'CREATE TABLE pears (id INT);')
    expect(await runMigrations(database.pool, directory)).toEqual([
      '0002_pears.sql',
    ])
    expect(await tableExists('pears')).toBe(true)
  })

  it('applies each migration once when two runners start together', async () => {
    await writeMigration(
      '0001_apples.sql',
      'CREATE TABLE apples (id INT); SELECT pg_sleep(0.2);',
    )

    const [first, second] = await Promise.all([
      runMigrations(database.pool, directory),
      runMigrations(database.pool, directory),
    ])

    expect([...first, ...second]).toEqual(['0001_apples.sql'])
  })

  it('refuses to run when an applied file was edited', async () => {
    await writeMigration('0001_apples.sql', 'CREATE TABLE apples (id INT);')
    await runMigrations(database.pool, directory)

    await writeMigration('0001_apples.sql', 'CREATE TABLE apples (id TEXT);')

    await expect(runMigrations(database.pool, directory)).rejects.toThrow(
      '0001_apples.sql was edited',
    )
  })

  it('treats Windows and Linux line endings as the same file', async () => {
    await writeMigration(
      '0001_apples.sql',
      'CREATE TABLE apples (\n  id INT\n);\n',
    )
    await runMigrations(database.pool, directory)

    await writeMigration(
      '0001_apples.sql',
      'CREATE TABLE apples (\r\n  id INT\r\n);\r\n',
    )

    expect(await runMigrations(database.pool, directory)).toEqual([])
  })

  it('refuses to run when an applied migration has no file', async () => {
    await writeMigration('0001_apples.sql', 'CREATE TABLE apples (id INT);')
    await writeMigration('0002_pears.sql', 'CREATE TABLE pears (id INT);')
    await runMigrations(database.pool, directory)

    await rm(path.join(directory, '0002_pears.sql'))
    await writeMigration('0003_plums.sql', 'CREATE TABLE plums (id INT);')

    await expect(runMigrations(database.pool, directory)).rejects.toThrow(
      '0002_pears.sql has no matching file',
    )
    expect(await tableExists('plums')).toBe(false)
  })

  it('lists pending migrations and ignores unknown newer ones', async () => {
    await writeMigration('0001_apples.sql', 'CREATE TABLE apples (id INT);')

    expect(await getPendingMigrations(database.pool, directory)).toEqual([
      '0001_apples.sql',
    ])
    expect(await tableExists('schema_migrations')).toBe(false)

    await runMigrations(database.pool, directory)
    await database.pool.query(
      `INSERT INTO schema_migrations (name, checksum)
       VALUES ('9999_from_the_future.sql', 'unknown')`,
    )

    expect(await getPendingMigrations(database.pool, directory)).toEqual([])
  })
})

describe('task constraints', () => {
  it.each([
    ['status', 'finished', 'medium', 'tasks_status_check'],
    ['priority', 'todo', 'urgent', 'tasks_priority_check'],
  ])('rejects an invalid %s', async (_name, status, priority, constraint) => {
    await runMigrations(database.pool)

    await expect(
      database.pool.query(
        `INSERT INTO tasks (id, title, status, priority)
         VALUES ($1, 'Bad task', $2, $3)`,
        [crypto.randomUUID(), status, priority],
      ),
    ).rejects.toMatchObject({ code: '23514', constraint })
  })

  it('changes nothing when an existing task is invalid', async () => {
    await createOldTasksTable()
    await database.pool.query(
      `INSERT INTO tasks (id, title, status)
       VALUES ($1, 'Old bad task', 'finished')`,
      [crypto.randomUUID()],
    )
    const before = await database.pool.query('SELECT * FROM tasks')

    await expect(runMigrations(database.pool)).rejects.toThrow(
      '0002_add_task_checks.sql failed and was rolled back',
    )

    const after = await database.pool.query('SELECT * FROM tasks')
    expect(after.rows).toEqual(before.rows)

    const records = await database.pool.query(
      'SELECT name FROM schema_migrations',
    )
    expect(records.rows).toEqual([{ name: '0001_create_tasks.sql' }])
  })
})

async function insertUser(username: string): Promise<string> {
  const id = crypto.randomUUID()
  await database.pool.query(
    `INSERT INTO users (id, username, password_hash)
     VALUES ($1, $2, 'not-a-real-hash')`,
    [id, username],
  )
  return id
}

async function insertSession(
  userId: string,
  { hashLength = 32, lifetime = '7 days' } = {},
): Promise<void> {
  await database.pool.query(
    `INSERT INTO sessions (token_hash, user_id, expires_at)
     VALUES ($1, $2, now() + $3::interval)`,
    [Buffer.alloc(hashLength, 1), userId, lifetime],
  )
}

describe('user constraints', () => {
  beforeEach(async () => {
    await runMigrations(database.pool)
  })

  it.each(['abc', 'kevin_true-1', 'a'.repeat(30)])(
    'accepts the username %j',
    async (username) => {
      await expect(insertUser(username)).resolves.toEqual(expect.any(String))
    },
  )

  it.each(['Kevin', 'ab', 'a'.repeat(31), '_kevin', 'kevin true', 'kevin\n'])(
    'rejects the username %j',
    async (username) => {
      await expect(insertUser(username)).rejects.toMatchObject({
        code: '23514',
        constraint: 'users_username_check',
      })
    },
  )

  it('rejects a duplicate username', async () => {
    await insertUser('kevin')

    await expect(insertUser('kevin')).rejects.toMatchObject({
      code: '23505',
      constraint: 'users_username_key',
    })
  })
})

describe('session constraints', () => {
  beforeEach(async () => {
    await runMigrations(database.pool)
  })

  it('rejects a token hash that is not 32 bytes', async () => {
    const userId = await insertUser('kevin')

    await expect(
      insertSession(userId, { hashLength: 31 }),
    ).rejects.toMatchObject({
      code: '23514',
      constraint: 'sessions_token_hash_check',
    })
  })

  it('rejects a session that expires when it is created', async () => {
    const userId = await insertUser('kevin')

    await expect(
      insertSession(userId, { lifetime: '0 days' }),
    ).rejects.toMatchObject({
      code: '23514',
      constraint: 'sessions_expires_at_check',
    })
  })

  it('rejects a session for a user that does not exist', async () => {
    await expect(insertSession(crypto.randomUUID())).rejects.toMatchObject({
      code: '23503',
      constraint: 'sessions_user_id_fkey',
    })
  })

  it('deletes sessions when their user is deleted', async () => {
    const userId = await insertUser('kevin')
    await insertSession(userId)

    await database.pool.query('DELETE FROM users WHERE id = $1', [userId])

    const { rows } = await database.pool.query('SELECT * FROM sessions')
    expect(rows).toEqual([])
  })
})
