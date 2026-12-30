import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { copyFile } from 'node:fs/promises'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  getPendingMigrations,
  runMigrations,
  migrationsPath,
} from './migrate.js'
import { createEmptyDatabase, testPool } from './test/testDb.js'

const allMigrations = [
  '0001_create_tasks.sql',
  '0002_add_task_checks.sql',
  '0003_create_users_and_sessions.sql',
  '0004_add_task_owner.sql',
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

// Stops before 0004, so a test can add accounts and tasks first.
async function runMigrationsBeforeOwners(): Promise<void> {
  const directory = await mkdtemp(path.join(tmpdir(), 'migrations-'))
  try {
    for (const name of allMigrations.slice(0, 3)) {
      await copyFile(
        path.join(migrationsPath, name),
        path.join(directory, name),
      )
    }
    await runMigrations(database.pool, directory)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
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

    await runMigrationsBeforeOwners()
    const userId = await insertUser('12345')
    const applied = await runMigrations(database.pool)
    expect(applied).toEqual(['0004_add_task_owner.sql'])
    const after = await database.pool.query('SELECT * FROM tasks')
    expect(after.rows).toHaveLength(1)
    const updatedTask = { ...before.rows[0], user_id: userId }
    expect(after.rows).toEqual([updatedTask])
  })
  it('refuses to guess the owner when there are two accounts', async () => {
    // Arrange: old tasks table with 1 task (copy from the test above)
    await createOldTasksTable()

    await database.pool.query(
      `INSERT INTO tasks (id, title, status, priority, tags)
       VALUES ($1, 'My real task', 'in-progress', 'high', '{docker}')`,
      [crypto.randomUUID()],
    )

    // Arrange: run 0001-0003
    await runMigrationsBeforeOwners()

    // Arrange: create two accounts
    await insertUser('12345')
    await insertUser('5678')

    // Arrange: save the tasks as "before"
    const before = await database.pool.query('SELECT * FROM tasks')

    // Act + Assert: 21000 means the owner lookup found more than one account
    await expect(runMigrations(database.pool)).rejects.toMatchObject({
      message: '0004_add_task_owner.sql failed and was rolled back',
      cause: { code: '21000' },
    })
    const after = await database.pool.query('SELECT * FROM tasks')

    // Assert: the tasks are the same as before
    expect(after.rows).toEqual(before.rows)
  })

  it('succeeds with two accounts when there are no tasks to assign', async () => {
    await runMigrationsBeforeOwners()
    await insertUser('12345')
    await insertUser('5678')

    const applied = await runMigrations(database.pool)

    expect(applied).toEqual(['0004_add_task_owner.sql'])
    const tasks = await database.pool.query('SELECT * FROM tasks')
    expect(tasks.rows).toEqual([])
  })

  it('refuses to apply owner migration with no users', async () => {
    // Arrange: old tasks table with 1 task (copy from the test above)
    await createOldTasksTable()

    await database.pool.query(
      `INSERT INTO tasks (id, title, status, priority, tags)
       VALUES ($1, 'My real task', 'in-progress', 'high', '{docker}')`,
      [crypto.randomUUID()],
    )

    // Arrange: run 0001-0003
    await runMigrationsBeforeOwners()

    // Do not create any accounts

    // Arrange: save the tasks as "before"
    const before = await database.pool.query('SELECT * FROM tasks')

    // Act + Assert: 23502 means a task was left without an owner
    await expect(runMigrations(database.pool)).rejects.toMatchObject({
      message: '0004_add_task_owner.sql failed and was rolled back',
      cause: { code: '23502', table: 'tasks', column: 'user_id' },
    })
    const after = await database.pool.query('SELECT * FROM tasks')

    // Assert: the tasks are the same as before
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
    const userId = await insertUser('12345')

    await expect(
      database.pool.query(
        `INSERT INTO tasks (id, title, status, priority,user_id)
         VALUES ($1, 'Bad task', $2, $3,$4)`,
        [crypto.randomUUID(), status, priority, userId],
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

  it('deletes tasks when their user is deleted', async () => {
    await runMigrations(database.pool)
    const userId = await insertUser('kevin')

    await database.pool.query(
      `INSERT INTO tasks (id, title, status, priority, tags,user_id)
       VALUES ($1, 'My real task', 'in-progress', 'high', '{docker}',$2)`,
      [crypto.randomUUID(), userId],
    )

    await database.pool.query('DELETE FROM users WHERE id = $1', [userId])

    const { rows } = await database.pool.query(
      'SELECT * FROM tasks WHERE user_id= $1',
      [userId],
    )
    expect(rows).toEqual([])
  })

  it('rejects a task for a user that does not exist', async () => {
    await runMigrations(database.pool)
    const userId = crypto.randomUUID()

    await expect(
      database.pool.query(
        `INSERT INTO tasks (id, title, status, priority, tags,user_id)
       VALUES ($1, 'My real task', 'in-progress', 'high', '{docker}',$2)`,
        [crypto.randomUUID(), userId],
      ),
    ).rejects.toMatchObject({ code: '23503', constraint: 'tasks_user_id_fkey' })
  })

  it('rejects a task that does not have a user', async () => {
    await runMigrations(database.pool)

    await expect(
      database.pool.query(
        `INSERT INTO tasks (id, title, status, priority, tags)
       VALUES ($1, 'My real task', 'in-progress', 'high', '{docker}')`,
        [crypto.randomUUID()],
      ),
    ).rejects.toMatchObject({ code: '23502', column: 'user_id' })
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
