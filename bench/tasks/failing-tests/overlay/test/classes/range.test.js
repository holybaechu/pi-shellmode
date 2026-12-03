'use strict'

const { describe, test } = require('node:test')
const assert = require('node:assert/strict')
const Range = require('../../classes/range')
const Comparator = require('../../classes/comparator')
const rangeIncludes = require('../fixtures/range-include')
const rangeExcludes = require('../fixtures/range-exclude')
const rangeParse = require('../fixtures/range-parse')

const opts = (options) => (options && Object.keys(options).length ? ` ${JSON.stringify(options)}` : '')

describe('range tests', () => {
  for (const [range, ver, options] of rangeIncludes) {
    test(`${range} satisfied by ${ver}${opts(options)}`, () => {
      assert.ok(new Range(range, options).test(ver))
    })
  }
})

describe('range parsing', () => {
  for (const [range, expect, options] of rangeParse) {
    test(`${range} ${expect}${opts(options)}`, () => {
      if (expect === null) {
        assert.throws(() => new Range(range, options), TypeError)
      } else {
        assert.equal(new Range(range, options).range || '*', expect)
      }
    })
  }
})

describe('negative range tests', () => {
  for (const [range, ver, options] of rangeExcludes) {
    test(`${range} not satisfied by ${ver}${opts(options)}`, () => {
      assert.equal(new Range(range, options).test(ver), false)
    })
  }
})

test('strict vs loose ranges', () => {
  for (const [loose, comps] of [
    ['>=01.02.03', '>=1.2.3'],
    ['~1.02.03beta', '>=1.2.3-beta <1.3.0-0'],
  ]) {
    assert.throws(() => new Range(loose))
    assert.equal(new Range(loose, true).range, comps)
  }
})

test('tostrings', () => {
  assert.equal(new Range('>= v1.2.3').toString(), '>=1.2.3')
  assert.equal(new Range('1.x || 2.x').toString(), '>=1.0.0 <2.0.0-0||>=2.0.0 <3.0.0-0')
})

test('formatted value is calculated lazily and cached', () => {
  const r = new Range('>= v1.2.3')
  assert.equal(r.formatted, undefined)
  assert.equal(r.format(), '>=1.2.3')
  assert.equal(r.formatted, '>=1.2.3')
  assert.equal(r.format(), '>=1.2.3')
})

test('ranges intersect', () => {
  for (const [r0, r1, expect] of [
    ['1.3.0 || <1.0.0 >2.0.0', '1.3.0 || <1.0.0 >2.0.0', true],
    ['<1.0.0 >2.0.0', '>0.0.0', false],
    ['>0.0.0', '<1.0.0 >2.0.0', false],
    ['<1.0.0 >2.0.0', '>1.4.0 <1.6.0', false],
    ['<1.0.0 >2.0.0', '>1.4.0 <1.6.0 || 2.0.0', false],
    ['>1.0.0 <=2.0.0', '2.0.0', true],
    ['<1.0.0 >=2.0.0', '2.1.0', false],
    ['<1.0.0 >=2.0.0', '>1.4.0 <1.6.0 || 2.0.0', false],
    ['1.5.x', '<1.5.0', false],
    ['1.x', '1.5.x', true],
    ['*', '0.0.1', true],
    ['', '0.0.1', true],
  ]) {
    assert.equal(new Range(r0).intersects(new Range(r1)), expect, `${r0} <~> ${r1}`)
    assert.equal(new Range(r1).intersects(new Range(r0)), expect, `${r1} <~> ${r0}`)
  }
})

test('missing range parameter in range intersect', () => {
  assert.throws(() => new Range('1.0.0').intersects(), new TypeError('a Range is required'))
})

test('cache', () => {
  const cached = Symbol('cached')
  const r1 = new Range('1.0.0')
  r1.set[0][cached] = true
  const r2 = new Range('1.0.0')
  assert.equal(r1.set[0][cached], true)
  assert.equal(r2.set[0][cached], true)
})

test('range with a Comparator', () => {
  const comparator = new Comparator('>=1.2.3')
  const r = new Range(comparator)
  assert.equal(r.range, '>=1.2.3')
  assert.equal(r.set[0][0], comparator)
})
