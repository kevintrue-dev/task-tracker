import { describe, expect, it } from 'vitest'
import { isValidPassword, parseUsername } from './credentials.js'

describe('parseUsername', () => {
  it.each([
    ['abc', 'abc'],
    ['Kevin', 'kevin'],
    ['kevin_true-1', 'kevin_true-1'],
    ['7up', '7up'],
    ['a'.repeat(30), 'a'.repeat(30)],
  ])('turns %j into %j', (value, expected) => {
    expect(parseUsername(value)).toBe(expected)
  })

  it.each([
    '',
    'ab',
    'a'.repeat(31),
    '_kevin',
    '-kevin',
    'kevin true',
    ' kevin',
    'kevin\n',
    'kev\u0000in',
    'k\u00e9vin',
    undefined,
    null,
    42,
    { name: 'kevin' },
  ])('rejects %j', (value) => {
    expect(parseUsername(value)).toBeUndefined()
  })
})

describe('isValidPassword', () => {
  it.each([
    [11, false],
    [12, true],
    [128, true],
    [129, false],
  ])('for %i characters returns %s', (length, expected) => {
    expect(isValidPassword('a'.repeat(length))).toBe(expected)
  })

  it('counts an emoji as one character', () => {
    expect(isValidPassword('\u{1F600}'.repeat(11))).toBe(false)
    expect(isValidPassword('\u{1F600}'.repeat(12))).toBe(true)
  })

  it('needs no capitals, numbers or symbols', () => {
    expect(isValidPassword('just some plain words')).toBe(true)
  })

  it.each([undefined, null, 123456789012, { length: 20 }])(
    'rejects the non-string %j',
    (value) => {
      expect(isValidPassword(value)).toBe(false)
    },
  )
})
