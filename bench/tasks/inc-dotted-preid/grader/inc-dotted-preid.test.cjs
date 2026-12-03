'use strict'

// Rows from upstream's fix (npm/node-semver bea6028, "fix: increment dotted prerelease identifiers")
// plus the example from the issue text.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')

const semver = require(path.resolve(__dirname, '..'))

// [version, release, expected, options, identifier]
const cases = [
  ['1.2.3-alpha.beta.1', 'prerelease', '1.2.3-alpha.beta.2', undefined, 'alpha.beta'],
  ['3.0.0-alpha.beta.5.4', 'prerelease', '3.0.0-alpha.beta.5.5', false, 'alpha.beta'],
  ['3.0.0-alpha.beta.5.4', 'prerelease', '3.0.0-alpha.beta.5.5', false, 'alpha.beta.5'],
  ['3.0.0-alpha.beta.gamma', 'prerelease', '3.0.0-alpha.beta.0', false, 'alpha.beta'],
]

test('inc continues a dotted prerelease identifier', () => {
  for (const [version, release, expected, options, id] of cases) {
    assert.equal(semver.inc(version, release, options, id), expected, `inc(${version}, ${release}, ${id})`)
  }
})

test('SemVer#inc continues a dotted prerelease identifier', () => {
  for (const [version, release, expected, options, id] of cases) {
    const parsed = semver.parse(version, options)
    parsed.inc(release, id)
    assert.equal(parsed.version, expected, `${version}.inc(${release}, ${id})`)
    assert.equal(parsed.raw, expected)
  }
})
