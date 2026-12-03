'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const parseOptions = require('../../internal/parse-options')

test('falsey gets empty options object', () => {
  assert.deepEqual(parseOptions(null), {})
  assert.deepEqual(parseOptions(false), {})
  assert.deepEqual(parseOptions(undefined), {})
  assert.deepEqual(parseOptions(0), {})
})

test('truthy non-objects means loose mode', () => {
  assert.deepEqual(parseOptions('hello'), { loose: true })
  assert.deepEqual(parseOptions(true), { loose: true })
  assert.deepEqual(parseOptions(1), { loose: true })
})

test('objects are passed through as is', () => {
  const options = { includePrerelease: true, foo: 'bar' }
  assert.equal(parseOptions(options), options)
})
