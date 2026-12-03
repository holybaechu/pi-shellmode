'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const semver = require('../')
const { SEMVER_SPEC_VERSION, RELEASE_TYPES } = require('../internal/constants')

test('the package exports every function module under its name', () => {
  const names = {
    'compare-build': 'compareBuild',
    'compare-loose': 'compareLoose',
    'max-satisfying': 'maxSatisfying',
    'min-satisfying': 'minSatisfying',
    'min-version': 'minVersion',
    'to-comparators': 'toComparators',
    simplify: 'simplifyRange',
    valid: 'valid',
  }
  for (const dir of ['functions', 'ranges']) {
    for (const file of fs.readdirSync(path.join(__dirname, '..', dir))) {
      const base = path.basename(file, '.js')
      const name = dir === 'ranges' && base === 'valid' ? 'validRange' : names[base] || base
      assert.equal(semver[name], require(`../${dir}/${file}`), `${dir}/${file} is semver.${name}`)
    }
  }
})

test('the package exports the classes and constants', () => {
  assert.equal(semver.SemVer, require('../classes/semver'))
  assert.equal(semver.Range, require('../classes/range'))
  assert.equal(semver.Comparator, require('../classes/comparator'))
  assert.equal(semver.SEMVER_SPEC_VERSION, SEMVER_SPEC_VERSION)
  assert.deepEqual(semver.RELEASE_TYPES, RELEASE_TYPES)
  assert.equal(typeof semver.compareIdentifiers, 'function')
  assert.equal(typeof semver.rcompareIdentifiers, 'function')
})

test('preload exports the same object', () => {
  assert.equal(require('../preload'), semver)
})
