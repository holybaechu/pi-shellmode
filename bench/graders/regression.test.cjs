'use strict'

// Upstream semver v7.7.3's fixture-driven tests, ported to node:test. Every task's grader runs
// them, so a change that breaks existing behaviour fails even when its own tests pass.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')

const semver = require(path.resolve(__dirname, '..'))
const comparisons = require('./fixtures/comparisons.cjs')
const equality = require('./fixtures/equality.cjs')
const increments = require('./fixtures/increments.cjs')
const rangeInclude = require('./fixtures/range-include.cjs')
const rangeExclude = require('./fixtures/range-exclude.cjs')
const rangeParse = require('./fixtures/range-parse.cjs')
const validVersions = require('./fixtures/valid-versions.cjs')
const invalidVersions = require('./fixtures/invalid-versions.cjs')

test('comparisons', () => {
  for (const [v0, v1, loose] of comparisons) {
    assert.equal(semver.compare(v0, v1, loose), 1, `compare(${v0}, ${v1})`)
    assert.equal(semver.compare(v1, v0, loose), -1, `compare(${v1}, ${v0})`)
    assert.ok(semver.gt(v0, v1, loose), `gt(${v0}, ${v1})`)
    assert.ok(semver.lt(v1, v0, loose), `lt(${v1}, ${v0})`)
  }
})

test('equality', () => {
  for (const [v0, v1, loose] of equality) {
    assert.equal(semver.compare(v0, v1, loose), 0, `compare(${v0}, ${v1})`)
    assert.ok(semver.eq(v0, v1, loose), `eq(${v0}, ${v1})`)
  }
})

test('increments', () => {
  for (const [pre, what, wanted, options, id, base] of increments) {
    const cmd = `inc(${pre}, ${what}, ${id}, ${base})`
    assert.equal(semver.inc(pre, what, options, id, base), wanted, cmd)
    const parsed = semver.parse(pre, options)
    if (wanted) {
      parsed.inc(what, id, base)
      assert.equal(parsed.version, wanted, `${cmd} on a SemVer`)
    } else if (parsed) {
      assert.throws(() => parsed.inc(what, id, base), cmd)
    }
  }
})

test('ranges include', () => {
  for (const [range, version, options] of rangeInclude) {
    assert.ok(semver.satisfies(version, range, options), `${range} satisfied by ${version}`)
  }
})

test('ranges exclude', () => {
  for (const [range, version, options] of rangeExclude) {
    assert.ok(!semver.satisfies(version, range, options), `${range} not satisfied by ${version}`)
  }
})

test('range parsing', () => {
  for (const [range, expected, options] of rangeParse) {
    if (expected === null) {
      assert.throws(() => new semver.Range(range, options), TypeError, `invalid range: ${range}`)
    } else {
      assert.equal(new semver.Range(range, options).range || '*', expected, `${range} => ${expected}`)
    }
  }
})

test('valid versions', () => {
  for (const [v, major, minor, patch, prerelease, build] of validVersions) {
    const s = new semver.SemVer(v)
    assert.deepEqual([s.major, s.minor, s.patch, s.prerelease, s.build, s.raw], [major, minor, patch, prerelease, build, v], v)
  }
})

test('invalid versions', () => {
  // Some rows put the options before the message; upstream passes them through as is, and so does this.
  for (const [v, message, options] of invalidVersions) {
    assert.equal(semver.valid(v, options), null, String(message))
    assert.throws(() => new semver.SemVer(v, options), Error, String(message))
  }
})
