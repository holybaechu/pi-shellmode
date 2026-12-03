'use strict'

const { describe, test } = require('node:test')
const assert = require('node:assert/strict')
const diff = require('../../functions/diff')

describe('diff versions', () => {
  // [version1, version2, result]
  // diff(version1, version2) -> result
  for (const [v1, v2, wanted] of [
    ['1.2.3', '0.2.3', 'major'],
    ['0.2.3', '1.2.3', 'major'],
    ['1.4.5', '0.2.3', 'major'],
    ['1.2.3', '2.0.0-pre', 'premajor'],
    ['2.0.0-pre', '1.2.3', 'premajor'],
    ['1.2.3', '1.3.3', 'minor'],
    ['1.0.1', '1.1.0-pre', 'preminor'],
    ['1.2.3', '1.2.4', 'patch'],
    ['1.2.3', '1.2.4-pre', 'prepatch'],
    ['0.0.1', '0.0.1-pre', 'patch'],
    ['0.0.1', '0.0.1-pre-2', 'patch'],
    ['1.1.0', '1.1.0-pre', 'minor'],
    ['1.1.0-pre-1', '1.1.0-pre-2', 'prerelease'],
    ['1.0.0', '1.0.0', null],
    ['1.0.0-1', '1.0.0-1', null],
    ['0.0.2-1', '0.0.2', 'patch'],
    ['0.0.2-1', '0.0.3', 'patch'],
    ['0.0.2-1', '0.1.0', 'minor'],
    ['0.0.2-1', '1.0.0', 'major'],
    ['0.1.0-1', '0.1.0', 'minor'],
    ['1.0.0-1', '1.0.0', 'major'],
    ['1.0.0-1', '1.1.1', 'major'],
    ['1.0.0-1', '2.1.1', 'major'],
    ['1.0.1-1', '1.0.1', 'patch'],
    ['0.0.0-1', '0.0.0', 'major'],
    ['1.0.0-1', '2.0.0', 'major'],
    ['1.0.0-1', '2.0.0-1', 'premajor'],
    ['1.0.0-1', '1.1.0-1', 'preminor'],
    ['1.0.0-1', '1.0.1-1', 'prepatch'],
    ['1.7.2-1', '1.8.1', 'minor'],
    ['1.1.1-pre', '2.1.1-pre', 'premajor'],
    ['1.1.1-pre', '2.1.1', 'major'],
    ['1.2.3-1', '1.2.3', 'patch'],
    ['1.4.0-1', '2.3.5', 'major'],
    ['1.6.1-5', '1.7.2', 'minor'],
    ['2.0.0-1', '2.1.1', 'major'],
  ]) {
    test(`diff(${v1}, ${v2})`, () => {
      assert.equal(diff(v1, v2), wanted)
    })
  }
})

test('throws on bad version', () => {
  assert.throws(() => diff('bad', '1.2.3'), { name: 'TypeError', message: 'Invalid Version: bad' })
})
