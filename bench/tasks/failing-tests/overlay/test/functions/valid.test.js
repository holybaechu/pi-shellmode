'use strict'

const { describe, test } = require('node:test')
const assert = require('node:assert/strict')
const valid = require('../../functions/valid')
const SemVer = require('../../classes/semver')
const invalidVersions = require('../fixtures/invalid-versions')
const validVersions = require('../fixtures/valid-versions')
const { MAX_SAFE_INTEGER } = require('../../internal/constants')

describe('returns null instead of throwing when presented with garbage', () => {
  for (const [v, msg, opts] of invalidVersions) {
    test(String(msg), () => {
      assert.equal(valid(v, opts), null)
    })
  }
})

describe('validate a version into a SemVer object', () => {
  for (const [v] of validVersions) {
    test(`valid(${v})`, () => {
      assert.equal(valid(v), new SemVer(v).version)
    })
  }
})

test('valid with SemVer objects and options', () => {
  assert.equal(valid(new SemVer('4.5.6')), '4.5.6', 'return version if we got a SemVer obj')
  assert.equal(valid('4.2.0foo', true), '4.2.0-foo', 'looseness as a boolean')
  assert.equal(valid('4.2.0foo', { loose: true }), '4.2.0-foo', 'looseness as an option')
  assert.equal(valid(`1.2.${MAX_SAFE_INTEGER}`), `1.2.${MAX_SAFE_INTEGER}`)
  assert.equal(valid(`1.2.${MAX_SAFE_INTEGER}1`), null)
})
