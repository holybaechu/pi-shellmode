'use strict'

// Numeric identifiers compare by value again: build metadata (always strings), prerelease identifiers given as strings,
// and a numeric prerelease against a string preid. Build identifiers themselves must stay strings.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')

const semver = require(path.resolve(__dirname, '..'))

test('compareIdentifiers orders numeric strings by value', () => {
  assert.equal(semver.compareIdentifiers('9', '10'), -1)
  assert.equal(semver.compareIdentifiers('10', '9'), 1)
  assert.equal(semver.compareIdentifiers('010', '9'), 1)
  assert.equal(semver.compareIdentifiers('10', '10'), 0)
  assert.equal(semver.compareIdentifiers(1, '1'), 0)
  assert.equal(semver.compareIdentifiers('2', 'a'), -1)
  assert.equal(semver.compareIdentifiers('b', 'a'), 1)
  assert.equal(semver.rcompareIdentifiers('9', '10'), 1)
  assert.equal(semver.rcompareIdentifiers('10', '9'), -1)
})

test('build metadata orders numerically', () => {
  assert.equal(semver.compareBuild('1.0.0+9', '1.0.0+10'), -1)
  assert.equal(semver.compareBuild('1.0.0+build.11', '1.0.0+build.2'), 1)
  assert.equal(semver.compareBuild('1.0.0+build.2', '1.0.0+build.2'), 0)
  assert.equal(new semver.SemVer('1.0.0+20').compareBuild('1.0.0+3'), 1)
  assert.deepEqual(semver.sort(['3.0.0+10', '3.0.0+9', '3.0.0+100', '3.0.0']), ['3.0.0', '3.0.0+9', '3.0.0+10', '3.0.0+100'])
  assert.deepEqual(semver.rsort(['3.0.0+10', '3.0.0+9', '3.0.0+100', '3.0.0']), ['3.0.0+100', '3.0.0+10', '3.0.0+9', '3.0.0'])
})

test('prerelease increments with a numeric preid', () => {
  assert.equal(semver.inc('1.2.3-1.0', 'prerelease', '1'), '1.2.3-1.1')
  assert.equal(semver.inc('1.2.3-1.9', 'prerelease', '1'), '1.2.3-1.10')
  assert.equal(semver.inc('1.2.3-2.0', 'prerelease', '1'), '1.2.3-1.0')
})

test('build identifiers stay strings', () => {
  assert.deepEqual(semver.parse('1.2.3+010.7.build').build, ['010', '7', 'build'])
  assert.equal(semver.parse('1.2.3+010').version, '1.2.3')
})
