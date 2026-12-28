import express from 'express'
import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { createBasicAuth } from './basicAuth.js'

function createProtectedApp(password = '244466666') {
  const app = express()

  app.use(createBasicAuth({ username: 'user1', password: password }))

  app.get('/', (_req, res) => {
    res.status(200).send('It worked')
  })

  return app
}

describe('createBasicAuth', () => {
  it('allows the correct username and password', async () => {
    const response = await request(createProtectedApp())
      .get('/')
      .auth('user1', '244466666')

    expect(response.status).toBe(200)
    expect(response.text).toBe('It worked')
  })

  it('rejects the wrong password', async () => {
    const response = await request(createProtectedApp())
      .get('/')
      .auth('user1', 'wrongpassword')

    expect(response.status).toBe(401)
    expect(response.headers['www-authenticate']).toContain('Basic')
  })

  it('rejects the wrong username', async () => {
    const response = await request(createProtectedApp())
      .get('/')
      .auth('wronguser', '244466666')

    expect(response.status).toBe(401)
    expect(response.headers['www-authenticate']).toContain('Basic')
  })

  it('rejects a request with no credentials', async () => {
    const response = await request(createProtectedApp()).get('/')

    expect(response.status).toBe(401)
    expect(response.headers['www-authenticate']).toContain('Basic')
  })

  it('rejects a malformed Authorization header', async () => {
    const response = await request(createProtectedApp())
      .get('/')
      .set('Authorization', 'Basic not-valid-base64!')

    expect(response.status).toBe(401)
    expect(response.headers['www-authenticate']).toContain('Basic')
  })

  it('accepts a password with a colon', async () => {
    const response = await request(createProtectedApp('password:withcolon'))
      .get('/')
      .auth('user1', 'password:withcolon')

    expect(response.status).toBe(200)
    expect(response.text).toBe('It worked')
  })
})
