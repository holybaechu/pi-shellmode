'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const outside = require('../../ranges/outside')

test('outside with bad hilo throws', () => {
  assert.throws(() => outside('1.2.3', '>1.5.0', 'blerg', true), new TypeError('Must provide a hilo val of "<" or ">"'))
})

test('outside in both directions', () => {
  assert.equal(outside('2.0.0', '^1.2.3', '>'), true)
  assert.equal(outside('1.0.0', '^1.2.3', '<'), true)
  assert.equal(outside('1.5.0', '^1.2.3', '>'), false)
  assert.equal(outside('1.5.0', '^1.2.3', '<'), false)
  assert.equal(outside('3.0.0', '1.x || 2.x', '>'), true)
  assert.equal(outside('0.9.0', '1.x || 2.x', '<'), true)
})
