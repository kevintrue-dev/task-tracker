import { createApp } from './app.js'
import { createPool, getDatabaseUrl } from './db.js'
import { getPendingMigrations } from './migrate.js'
import {
  getBasicAuthCredentials,
  getRegistrationMode,
  getTrustProxyHops,
} from './config.js'

const port = Number(process.env.PORT ?? 3001)

const pool = createPool(getDatabaseUrl())

// Without this, losing an idle connection would crash the server.
// The pool has already removed it and opens a new one when needed.
pool.on('error', (error) => {
  console.error('Lost an idle database connection:', error.message)
})

const app = createApp(pool, {
  basicAuth: getBasicAuthCredentials(),
  secureCookies: process.env.NODE_ENV === 'production',
  registrationMode: getRegistrationMode(),
  trustProxyHops: getTrustProxyHops(),
})

async function checkDatabase() {
  const pending = await getPendingMigrations(pool)
  if (pending.length > 0) {
    throw new Error(
      `Missing migrations: ${pending.join(', ')}. Run npm run db:migrate`,
    )
  }
}

checkDatabase()
  .then(() => {
    app.listen(port, () => {
      console.log(`API listening on http://localhost:${port}`)
    })
  })
  .catch((error) => {
    console.error(
      'Could not start the server. Is Docker db running and migrated?',
      error,
    )
    process.exit(1)
  })
