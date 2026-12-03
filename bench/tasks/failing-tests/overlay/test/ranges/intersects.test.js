'use strict'

const { describe, test } = require('node:test')
const assert = require('node:assert/strict')
const intersects = require('../../ranges/intersects')
const Range = require('../../classes/range')

describe('intersect ranges', () => {
  // [range1, range2, expected intersection]
  for (const [r0, r1, expect, options] of [
    ['1.3.0 || <1.0.0 >2.0.0', '1.3.0 || <1.0.0 >2.0.0', true],
    ['<1.0.0 >2.0.0', '>0.0.0', false],
    ['>0.0.0', '<1.0.0 >2.0.0', false],
    ['<1.0.0 >2.0.0', '>1.4.0 <1.6.0', false],
    ['<1.0.0 >2.0.0', '>1.4.0 <1.6.0 || 2.0.0', false],
    ['>1.0.0 <=2.0.0', '2.0.0', true],
    ['<1.0.0 >=2.0.0', '2.1.0', false],
    ['<1.0.0 >=2.0.0', '>1.4.0 <1.6.0 || 2.0.0', false],
    ['1.5.x', '<1.5.0', false],
    ['1.5.x', '>1.5.0', true],
    ['1.x', '1.5.x', true],
    ['1.x', '>=1.5.0', true],
    ['~1.0.0', '1.0.x', true],
    ['^1.0.0', '~1.9.9', true],
    ['^1.0.0', '2.x', false],
    ['^2.1.0', '~2.0.0', false],
    ['>=1.0.0 <1.4.0', '>1.4.0', false],
    ['<1.4.0', '>=1.4.0', false],
    ['*', '0.0.1', true],
    ['*', '>=1.0.0', true],
    ['*', '<=1.0.0', true],
    ['', '1.0.0', true],
    ['>=1.0.0-rc.0', '<1.0.0', true],
    ['<1.0.0-rc.0', '>=1.0.0', false],
    ['x', 'x', true],
    ['=1.0.0', '1.0.0', true],
    ['^0.1.0', '<0.1.0', false],
    ['^0.1.0', '0.1.5', true],
    ['^0.0.1', '0.0.2', false],
    ['>=1.2.3-pre.1', '<1.2.3', true],
    ['>=1.2.3-pre.1', '<1.2.3', true, { includePrerelease: true }],
  ]) {
    test(`${r0} <~> ${r1}${options ? ` ${JSON.stringify(options)}` : ''}`, () => {
      assert.equal(intersects(r0, r1, options), expect)
      assert.equal(intersects(r1, r0, options), expect)
      assert.equal(new Range(r0, options).intersects(new Range(r1, options), options), expect)
    })
  }
})

test('missing comparator parameter in intersect comparators', () => {
  assert.throws(() => intersects('2.0.0'), TypeError)
})
