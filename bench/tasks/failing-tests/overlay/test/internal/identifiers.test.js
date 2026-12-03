'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { compareIdentifiers, rcompareIdentifiers } = require('../../internal/identifiers')

test('compareIdentifiers', () => {
  assert.equal(compareIdentifiers('1', '2'), -1)
  assert.equal(compareIdentifiers('alpha', 'beta'), -1)
  assert.equal(compareIdentifiers('0', 'beta'), -1)
  assert.equal(compareIdentifiers('0', '0'), 0)
})

test('rcompareIdentifiers', () => {
  assert.equal(rcompareIdentifiers('1', '2'), 1)
  assert.equal(rcompareIdentifiers('alpha', 'beta'), 1)
  assert.equal(rcompareIdentifiers('beta', '0'), -1)
  assert.equal(rcompareIdentifiers('0', '0'), 0)
})

test('numeric identifiers are compared as numbers', () => {
  assert.equal(compareIdentifiers('9', '10'), -1)
  assert.equal(compareIdentifiers('10', '9'), 1)
  assert.equal(compareIdentifiers(9, 10), -1)
  assert.equal(compareIdentifiers(1, '1'), 0)
  assert.equal(rcompareIdentifiers('9', '10'), 1)
})

test('numeric identifiers sort before alphanumeric ones', () => {
  assert.equal(compareIdentifiers(1, 'alpha'), -1)
  assert.equal(compareIdentifiers('alpha', 1), 1)
  assert.equal(compareIdentifiers('100', 'a'), -1)
})
