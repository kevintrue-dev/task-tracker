import { createApp } from './app.js'
import { createPool, createSchema, seedIfEmpty } from './db.js'

const port = Number(process.env.PORT ?? 3001)
const databaseUrl =
  process.env.DATABASE_URL ??
  'postgres://tasktracker:tasktracker@localhost:5432/tasktracker'

const pool = createPool(databaseUrl)
const app = createApp(pool)

async function initDatabase() {
  await createSchema(pool)
  await seedIfEmpty(pool)
}

initDatabase()
  .then(() => {
    app.listen(port, () => {
      console.log(`API listening on http://localhost:${port}`)
    })
  })
  .catch((error) => {
    console.error('Could not connect to Postgres. Is Docker db running?', error)
    process.exit(1)
  })