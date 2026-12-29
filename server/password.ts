import { argon2, randomBytes, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const argon2Async = promisify(argon2)

const settings = {
  memory: 19456, // KiB, so 19 MiB
  passes: 2,
  parallelism: 1,
  tagLength: 32, // bytes in the finished hash
}
const saltLength = 16
// Matches only our exact settings, so a stored value can never choose its own.
// 22 and 43 characters are 16 and 32 bytes in base64 without padding.
const storedHashPattern =
  /^\$argon2id\$v=19\$m=19456,t=2,p=1\$([A-Za-z0-9+/]{22})\$([A-Za-z0-9+/]{43})$/

function toBase64(bytes: Buffer): string {
  return bytes.toString('base64').replaceAll('=', '')
}

function deriveHash(password: string, salt: Buffer): Promise<Buffer> {
  return argon2Async('argon2id', {
    ...settings,
    message: password.normalize('NFC'),
    nonce: salt,
  })
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(saltLength)
  const hash = await deriveHash(password, salt)
  const { memory, passes, parallelism } = settings

  return `$argon2id$v=19$m=${memory},t=${passes},p=${parallelism}$${toBase64(salt)}$${toBase64(hash)}`
}

export async function verifyPassword(
  password: string,
  storedHash: string,
): Promise<boolean> {
  const match = storedHashPattern.exec(storedHash)

  if (!match) {
    console.error('A stored password hash has an unexpected format')
    return false
  }

  const salt = Buffer.from(match[1], 'base64')
  const expected = Buffer.from(match[2], 'base64')
  const actual = await deriveHash(password, salt)

  return timingSafeEqual(actual, expected)
}

let dummyHash: Promise<string> | undefined

// Login checks this when the username is unknown, so both cases do equal work.
export function getDummyHash(): Promise<string> {
  dummyHash ??= hashPassword(randomBytes(32).toString('base64')).catch(
    (error) => {
      dummyHash = undefined // Let the next login try again.
      throw error
    },
  )
  return dummyHash
}
