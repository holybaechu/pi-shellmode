'use strict'

const { describe, test } = require('node:test')
const assert = require('node:assert/strict')
const parse = require('../../functions/parse')
const SemVer = require('../../classes/semver')
const invalidVersions = require('../fixtures/invalid-versions')

describe('returns null instead of throwing when presented with garbage', () => {
  for (const [v, msg, opts] of invalidVersions) {
    test(String(msg), () => {
      assert.equal(parse(v, opts), null)
    })
  }
})

test('throw errors if asked to', () => {
  assert.throws(() => parse('bad', null, true), { name: 'TypeError', message: 'Invalid Version: bad' })
  assert.throws(() => parse([], null, true), { name: 'TypeError', message: 'Invalid version. Must be a string. Got type "object".' })
})

test('parse a version into a SemVer object', () => {
  assert.ok(parse('1.2.3') instanceof SemVer)
  const s = new SemVer('4.5.6')
  assert.equal(parse(s), s, 'just return it if its a SemVer obj')
  const loose = new SemVer('4.2.0', { loose: true })
  assert.equal(parse('4.2.0', true).version, loose.version, 'looseness as a boolean')
  assert.equal(parse('4.2.0', { loose: true }).version, loose.version, 'looseness as an option')
})
