'use strict'

// #676 stays fixed: a blank alternative next to others is ignored instead of widening the range to `*`. A range that is
// nothing but blank alternatives (`''`, `||`) still means `*`, which the shared regression tests check as well.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')

const semver = require(path.resolve(__dirname, '..'))

test('a blank alternative next to others is ignored', () => {
  assert.equal(semver.validRange('^1.2.0 ||'), '>=1.2.0 <2.0.0-0')
  assert.equal(semver.validRange('|| ^1.2.0'), '>=1.2.0 <2.0.0-0')
  assert.equal(semver.validRange('1.x || || 2.x'), '>=1.0.0 <2.0.0-0||>=2.0.0 <3.0.0-0')
  assert.equal(semver.validRange('>=1.2.3 <2.0.0 ||  '), '>=1.2.3 <2.0.0')
  assert.equal(new semver.Range('1.x ||', { includePrerelease: true }).range, '>=1.0.0-0 <2.0.0-0')
  assert.equal(new semver.Range('=1.2.3 ||', { loose: true }).range, '1.2.3')
})

test('a blank alternative no longer matches every version', () => {
  assert.equal(semver.satisfies('9.9.9', '^1.2.0 ||'), false)
  assert.equal(semver.satisfies('1.5.0', '^1.2.0 ||'), true)
  assert.equal(semver.satisfies('0.1.0', '|| ^1.2.0'), false)
  assert.equal(semver.satisfies('3.0.0', '1.x || || 2.x'), false)
  assert.equal(semver.maxSatisfying(['1.5.0', '9.9.9'], '^1.2.0 ||'), '1.5.0')
  assert.equal(semver.intersects('^1.2.0 ||', '>=3.0.0'), false)
  assert.equal(semver.minVersion('|| ^1.2.0').version, '1.2.0')
})

test('a range of only blank alternatives still means any version', () => {
  for (const range of ['', '||', ' || ', '|| ||', '||||']) {
    assert.equal(semver.validRange(range), '*', JSON.stringify(range))
    assert.equal(semver.satisfies('3.4.5', range), true, JSON.stringify(range))
  }
})
