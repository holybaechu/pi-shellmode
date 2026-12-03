'use strict'

// Rows from upstream's fix (npm/node-semver e583226, "fix: reject numeric segments after x-ranges")
// plus the examples from the issue text.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')

const semver = require(path.resolve(__dirname, '..'))

const invalid = ['1.x.5', '1.*.5', '1.X.5', '1.x.5 || 2.x', 'x.1', 'x.1.2', 'x.x.1']

// Ranges that must keep their current meaning.
const valid = [
  ['1.x', '>=1.0.0 <2.0.0-0'],
  ['1.x.x', '>=1.0.0 <2.0.0-0'],
  ['1.2.x', '>=1.2.0 <1.3.0-0'],
  ['1.*', '>=1.0.0 <2.0.0-0'],
  ['x', '*'],
  ['*', '*'],
  ['x.x', '*'],
  ['~1.x', '>=1.0.0 <2.0.0-0'],
  ['^1.x', '>=1.0.0 <2.0.0-0'],
  ['1.x || 2.x', '>=1.0.0 <2.0.0-0||>=2.0.0 <3.0.0-0'],
]

test('a number after a wildcard makes the range invalid', () => {
  for (const range of invalid) {
    assert.throws(() => new semver.Range(range), TypeError, range)
    assert.equal(semver.validRange(range), null, range)
    assert.equal(semver.satisfies('1.9.0', range), false, range)
    assert.equal(semver.satisfies('1.0.5', range), false, range)
  }
})

test('wildcard ranges without a trailing number keep working', () => {
  for (const [range, expected] of valid) {
    assert.equal(semver.validRange(range), expected, range)
  }
  assert.ok(semver.satisfies('1.9.0', '1.x'))
  assert.ok(semver.satisfies('2.3.4', '1.x || 2.x'))
})
