'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const Comparator = require('../../classes/comparator')
const SemVer = require('../../classes/semver')

test('comparator testing', () => {
  const c = new Comparator('>=1.2.3')
  assert.ok(c.test('1.2.4'))
  const c2 = new Comparator(c)
  assert.ok(c2.test('1.2.4'))
  const c3 = new Comparator(c, true)
  assert.ok(c3.test('1.2.4'))
  assert.ok(!c.test('1.2.3-pre'))
  // test an invalid version, should not throw
  const c4 = new Comparator(c)
  assert.ok(!c4.test('not a version string'))
})

test('tostrings', () => {
  assert.equal(new Comparator('>= v1.2.3').toString(), '>=1.2.3')
})

test('intersect comparators', () => {
  for (const [c0, c1, expect, options] of [
    ['>=1.2.3', '>=1.2.4', true],
    ['>=1.2.3', '<1.2.3', false],
    ['>1.0.0', '<=1.0.0', false],
    ['>=1.0.0', '<=1.0.0', true],
    ['', '>=1.0.0', true],
    ['=1.0.0', '>=1.0.0', true],
    ['=1.0.0', '>1.0.0', false],
    ['=1.0.0-rc.1', '>=1.0.0-rc.0', true],
    ['<1.0.0-rc.1', '>1.0.0-rc.0', true],
    ['<2.0.0-rc.0', '>1.0.0', true],
    ['<1.0.0', '>1.0.0', false],
    ['>1.0.0', '>2.0.0', true],
    ['<1.0.0', '<2.0.0', true],
    ['>1.0.0-rc.1', '<1.0.0', true, { includePrerelease: true }],
    ['=1.0.0-rc.1', '=1.0.0-rc.1', true],
  ]) {
    const comp0 = new Comparator(c0)
    const comp1 = new Comparator(c1)
    assert.equal(comp0.intersects(comp1, options), expect, `${c0} intersects ${c1}`)
    assert.equal(comp1.intersects(comp0, options), expect, `${c1} intersects ${c0}`)
  }
})

test('intersect demands another comparator', () => {
  const c = new Comparator('>=1.2.3')
  assert.throws(() => c.intersects(), new TypeError('a Comparator is required'))
})

test('ANY matches anything', () => {
  const c = new Comparator('')
  assert.equal(c.semver, Comparator.ANY)
  assert.ok(c.test('1.2.3'))
  assert.ok(c.test(new SemVer('999.999.999')))
})

test('equals', () => {
  assert.equal(new Comparator('').value, '')
  assert.equal(new Comparator('>=1.2.3').operator, '>=')
  assert.equal(new Comparator('1.2.3').operator, '')
  assert.equal(new Comparator('=1.2.3').operator, '')
  assert.throws(() => new Comparator('foo bar baz'), new TypeError('Invalid comparator: foo bar baz'))
})
