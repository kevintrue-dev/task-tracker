import type pg from 'pg'
import { createSession, type AuthUser } from './session.js'

// Any fixed number works, but it must differ from the migration lock.
const registrationLockId = 727002

interface NewAccount {
  username: string
  passwordHash: string
  maxAccounts: number
}

type CreateAccountResult =
  | { status: 'created'; user: AuthUser; token: string }
  | { status: 'full' }
  | { status: 'taken' }

export async function createAccount(
  pool: pg.Pool,
  { username, passwordHash, maxAccounts }: NewAccount,
): Promise<CreateAccountResult> {
  const client = await pool.connect()

  // The pool doesn't listen for errors while we hold a client, and an unheard
  // error would crash the server. The running query still reports the failure.
  const ignoreError = () => {}
  client.on('error', ignoreError)

  try {
    await client.query('BEGIN')
    // Registrations take turns, so two can't both claim the last place.
    await client.query('SELECT pg_advisory_xact_lock($1)', [registrationLockId])

    const { rows } = await client.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM users',
    )
    if (rows[0].count >= maxAccounts) {
      await client.query('ROLLBACK')
      return { status: 'full' }
    }

    const user: AuthUser = { id: crypto.randomUUID(), username }
    const inserted = await client.query(
      `INSERT INTO users (id, username, password_hash)
       VALUES ($1, $2, $3)
       ON CONFLICT (username) DO NOTHING`,
      [user.id, user.username, passwordHash],
    )
    if (inserted.rowCount === 0) {
      await client.query('ROLLBACK')
      return { status: 'taken' }
    }

    const token = await createSession(client, user.id)
    //Dont need to do anything with the return tasks so we just run the query, we run just before commit to make sure
    //all items are added in the transaction
    await client.query(
      `INSERT INTO tasks (id, title, description, status, priority, project_id,completed_at, user_id)
        VALUES
          (gen_random_uuid(),'Create your account','Your''re all set.','done','low','personal',now(), $1),
          (gen_random_uuid(),'Explore the task board','Try the search and filters.','in-progress','medium','learning',NULL, $1),
          (gen_random_uuid(),'Add your first task','Give it a title, project and priority.','todo','high','personal',NULL, $1) `,
      [user.id],
    )

    await client.query('COMMIT')
    return { status: 'created', user, token }
  } catch (error) {
    // If ROLLBACK also fails, still report the original error.
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    client.off('error', ignoreError)
    client.release()
  }
}
