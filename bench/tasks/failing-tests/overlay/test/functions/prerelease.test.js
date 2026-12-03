'use strict'

const { describe, test } = require('node:test')
const assert = require('node:assert/strict')
const prerelease = require('../../functions/prerelease')

describe('prerelease', () => {
  // [prereleaseParts, version, loose]
  for (const [expected, version, loose] of [
    [['alpha', 1], '1.2.2-alpha.1'],
    [[1], '0.6.1-1'],
    [['beta', 2], '1.0.0-beta.2'],
    [['pre'], 'v0.5.4-pre'],
    [['alpha', 1], '1.2.2-alpha.1', false],
    [['beta'], '0.6.1beta', true],
    [null, '1.0.0', true],
    [null, '~2.0.0-alpha.1', false],
    [null, 'invalid version'],
  ]) {
    test(`prerelease(${version})`, () => {
      assert.deepEqual(prerelease(version, loose), expected)
    })
  }
})
