'use strict'

// Ported from upstream's tests for the feature (npm/node-semver 0d0a0a2, "feat: Add `truncate` function").
const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const semver = require(root)
const validVersions = require('./fixtures/valid-versions.cjs')

// [version, releaseType, result]
const truncations = [
  ['1.2.3-foo', 'patch', '1.2.3'],
  ['1.2.3', 'patch', '1.2.3'],
  ['1.2.3', 'minor', '1.2.0'],
  ['1.2.3', 'major', '1.0.0'],
  ['1.2.3', 'fake', null],
  ['fake', 'major', null],
  ['4.5.6-rc2', 'prerelease', '4.5.6-rc2'],
  ['4.5.6-rc2', 'prepatch', '4.5.6-rc2'],
  ['4.5.6-rc2', 'preminor', '4.5.6-rc2'],
  ['4.5.6-rc2', 'premajor', '4.5.6-rc2'],
  ['4.5.6-rc2', 'patch', '4.5.6'],
  ['4.5.6-rc2', 'minor', '4.5.0'],
  ['4.5.6-rc2', 'major', '4.0.0'],
  ['4.5.6+dadb0d', 'prerelease', '4.5.6'],
  ['4.5.6+dadb0d', 'prepatch', '4.5.6'],
  ['4.5.6+dadb0d', 'preminor', '4.5.6'],
  ['4.5.6+dadb0d', 'premajor', '4.5.6'],
  ['4.5.6+dadb0d', 'patch', '4.5.6'],
  ['4.5.6+dadb0d', 'minor', '4.5.0'],
  ['4.5.6+dadb0d', 'major', '4.0.0'],
  ['4.5.6-rc2+dadb0d', 'prerelease', '4.5.6-rc2'],
  ['4.5.6-rc2+dadb0d', 'prepatch', '4.5.6-rc2'],
  ['4.5.6-rc2+dadb0d', 'preminor', '4.5.6-rc2'],
  ['4.5.6-rc2+dadb0d', 'premajor', '4.5.6-rc2'],
  ['4.5.6-rc2+dadb0d', 'patch', '4.5.6'],
  ['4.5.6-rc2+dadb0d', 'minor', '4.5.0'],
  ['4.5.6-rc2+dadb0d', 'major', '4.0.0'],
]

const frozen = (version) => Object.freeze(semver.parse(version))

test('truncate is exported from the package and as semver/functions/truncate', () => {
  assert.equal(typeof semver.truncate, 'function')
  assert.equal(require(path.join(root, 'functions', 'truncate.js')), semver.truncate)
})

test('truncate fixture versions, from strings and from frozen SemVer objects', () => {
  for (const [version, releaseType, expected] of truncations) {
    const cmd = `truncate(${version}, ${releaseType})`
    assert.equal(semver.truncate(version, releaseType), expected, cmd)
    if (semver.valid(version)) {
      assert.equal(semver.truncate(frozen(version), releaseType), expected, `${cmd} on a SemVer`)
    }
  }
})

test('pre* release types only remove build metadata', () => {
  for (const releaseType of ['prerelease', 'prepatch', 'preminor', 'premajor']) {
    for (const [version] of validVersions) {
      const expected = semver.parse(version).version
      const actual = semver.truncate(version, releaseType)
      assert.equal(actual, expected, `truncate(${version}, ${releaseType})`)
      assert.deepEqual(semver.parse(actual).build, [])
    }
  }
})
