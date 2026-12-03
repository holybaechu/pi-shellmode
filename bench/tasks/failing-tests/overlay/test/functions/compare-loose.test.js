'use strict'

const { describe, test } = require('node:test')
const assert = require('node:assert/strict')
const compareLoose = require('../../functions/compare-loose')
const SemVer = require('../../classes/semver')
const eq = require('../../functions/eq')

describe('strict vs loose version numbers', () => {
  for (const [loose, strict] of [
    ['=1.2.3', '1.2.3'],
    ['01.02.03', '1.2.3'],
    ['1.2.3-beta.01', '1.2.3-beta.1'],
    ['   =1.2.3', '1.2.3'],
    ['1.2.3foo', '1.2.3-foo'],
  ]) {
    test(`${loose} == ${strict}`, () => {
      assert.equal(new SemVer(loose, true).version, strict)
      assert.ok(eq(loose, strict, true))
      assert.throws(() => eq(loose, strict))
      assert.throws(() => new SemVer(strict).compare(loose))
      assert.equal(compareLoose(strict, loose), 0)
    })
  }
})

test('compareLoose', () => {
  assert.equal(compareLoose('1.0.0', '0.9.9'), 1)
  assert.equal(compareLoose('=1.0.0', '1.0.1'), -1)
  assert.equal(compareLoose('v1.2.3', '=1.2.3'), 0)
})
