import type { RequestHandler, Response } from 'express'
import { createHash, timingSafeEqual } from 'node:crypto'

function rejectUnauthorized(res: Response) {
  res.setHeader(
    'WWW-Authenticate',
    'Basic realm="Task Tracker", charset="UTF-8"',
  )
  res.status(401).send('Unauthorized')
}

export interface BasicAuthCredentials {
  username: string
  password: string
}

function safeEqual(supplied: string, expected: string) {
  const suppliedHash = createHash('sha256').update(supplied).digest()
  const expectedHash = createHash('sha256').update(expected).digest()

  return timingSafeEqual(suppliedHash, expectedHash)
}

export function createBasicAuth({
  username,
  password,
}: BasicAuthCredentials): RequestHandler {
  return (req, res, next) => {
    const authorization = req.headers.authorization
    const match = authorization?.match(/^Basic\s+(.+)$/i)

    if (!match) {
      rejectUnauthorized(res)
      return
    }
    const encodedCredentials = match[1]

    if (
      !/^[A-Za-z0-9+/]+={0,2}$/.test(encodedCredentials) ||
      encodedCredentials.length % 4 === 1
    ) {
      rejectUnauthorized(res)
      return
    }

    const decodedCredentials = Buffer.from(
      encodedCredentials,
      'base64',
    ).toString('utf8')

    const colonIndex = decodedCredentials.indexOf(':')

    if (colonIndex === -1) {
      rejectUnauthorized(res)
      return
    }

    const suppliedUsername = decodedCredentials.slice(0, colonIndex)
    const suppliedPassword = decodedCredentials.slice(colonIndex + 1)
    // Decode and check the credentials next.
    const usernameMatches = safeEqual(suppliedUsername, username)
    const passwordMatches = safeEqual(suppliedPassword, password)

    if (usernameMatches && passwordMatches) {
      next()
      return
    }

    rejectUnauthorized(res)
  }
}
