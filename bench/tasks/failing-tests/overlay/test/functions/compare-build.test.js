'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const compareBuild = require('../../functions/compare-build')
const SemVer = require('../../classes/semver')

test('compareBuild', () => {
  const noBuild = new SemVer('1.0.0')
  const build0 = new SemVer('1.0.0+0')
  const build1 = new SemVer('1.0.0+1')
  const build10 = new SemVer('1.0.0+1.0')
  assert.equal(compareBuild(noBuild, build0), -1)
  assert.equal(compareBuild(build0, build0), 0)
  assert.equal(compareBuild(build0, noBuild), 1)
  assert.equal(compareBuild(build0, '1.0.0+0.0'), -1)
  assert.equal(compareBuild(build0, build1), -1)
  assert.equal(compareBuild(build1, build0), 1)
  assert.equal(compareBuild(build10, build1), 1)
})

test('compareBuild orders numeric build identifiers by value', () => {
  assert.equal(compareBuild('1.0.0+9', '1.0.0+10'), -1)
  assert.equal(compareBuild('1.0.0+build.10', '1.0.0+build.9'), 1)
  assert.equal(compareBuild('1.0.0+build.10', '1.0.0+build.10'), 0)
  assert.equal(compareBuild('1.0.0+20260101.3', '1.0.0+20260101.12'), -1)
})

test('compareBuild compares the version before the build', () => {
  assert.equal(compareBuild('1.0.1+0', '1.0.0+9'), 1)
  assert.equal(compareBuild('1.0.0-rc.1+9', '1.0.0+0'), -1)
  assert.equal(compareBuild('2.0.0+alpha', '2.0.0+beta'), -1)
})
