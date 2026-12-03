'use strict'

const { describe, test } = require('node:test')
const assert = require('node:assert/strict')
const coerce = require('../../functions/coerce')
const parse = require('../../functions/parse')
const valid = require('../../functions/valid')

const r = (text) => (count) => text.repeat(count)

describe('coerce to null', () => {
  for (const input of [
    null,
    { version: '1.2.3' },
    function () {
      return '1.2.3'
    },
    '',
    '.',
    'version one',
    r('9')(16),
    r('1')(17),
    `a${r('9')(16)}`,
    `a${r('1')(17)}`,
    `${r('9')(16)}a`,
    `${r('1')(17)}a`,
    `${r('9')(16)}.4.7.4`,
    `${r('9')(16)}.${r('2')(16)}.${r('3')(16)}`,
    `${r('1')(16)}.${r('9')(16)}.${r('3')(16)}`,
    `${r('1')(16)}.${r('2')(16)}.${r('9')(16)}`,
  ]) {
    test(`coerce(${typeof input === 'string' ? JSON.stringify(input) : String(input).split('\n')[0]})`, () => {
      assert.equal(coerce(input), null)
    })
  }
})

describe('coerce to valid', () => {
  for (const [input, expected, options] of [
    [parse('1.2.3'), '1.2.3'],
    ['.1', '1.0.0'],
    ['.1.', '1.0.0'],
    ['..1', '1.0.0'],
    ['.1.1', '1.1.0'],
    ['1.', '1.0.0'],
    ['1.0', '1.0.0'],
    ['1.0.0', '1.0.0'],
    ['0', '0.0.0'],
    ['0.0', '0.0.0'],
    ['0.0.0', '0.0.0'],
    ['0.1', '0.1.0'],
    ['0.0.1', '0.0.1'],
    ['0.1.1', '0.1.1'],
    ['1', '1.0.0'],
    ['1.2', '1.2.0'],
    ['1.2.3', '1.2.3'],
    ['1.2.3.4', '1.2.3'],
    ['13', '13.0.0'],
    ['35.12', '35.12.0'],
    ['35.12.18', '35.12.18'],
    ['35.12.18.24', '35.12.18'],
    ['v1', '1.0.0'],
    ['v1.2', '1.2.0'],
    ['v1.2.3', '1.2.3'],
    ['v1.2.3.4', '1.2.3'],
    [' 1', '1.0.0'],
    ['1 ', '1.0.0'],
    ['1 0', '1.0.0'],
    ['1 1', '1.0.0'],
    ['1.1 1', '1.1.0'],
    ['1.1-1', '1.1.0'],
    ['a1', '1.0.0'],
    ['a1a', '1.0.0'],
    ['1a', '1.0.0'],
    ['version 1', '1.0.0'],
    ['version1', '1.0.0'],
    ['version1.0', '1.0.0'],
    ['version1.1', '1.1.0'],
    ['42.6.7.9.3-alpha', '42.6.7'],
    ['v2', '2.0.0'],
    ['v3.4 replaces v3.3.1', '3.4.0'],
    ['4.6.3.9.2-alpha2', '4.6.3'],
    [`${r('1')(17)}.2`, '2.0.0'],
    [`${r('1')(17)}.2.3`, '2.3.0'],
    [`1.${r('2')(17)}.3`, '1.0.0'],
    [`1.2.${r('3')(17)}`, '1.2.0'],
    [`${r('1')(17)}.2.3.4`, '2.3.4'],
    [`1.${r('2')(17)}.3.4`, '1.0.0'],
    [`1.2.${r('3')(17)}.4`, '1.2.0'],
    [`${r('1')(17)}.${r('2')(16)}.${r('3')(16)}`, `${r('2')(16)}.${r('3')(16)}.0`],
    [`${r('1')(16)}.${r('2')(17)}.${r('3')(16)}`, `${r('1')(16)}.0.0`],
    [`${r('1')(16)}.${r('2')(16)}.${r('3')(17)}`, `${r('1')(16)}.${r('2')(16)}.0`],
    [`11${r('.1')(126)}`, '11.1.1'],
    [r('1')(16), `${r('1')(16)}.0.0`],
    [`a${r('1')(16)}`, `${r('1')(16)}.0.0`],
    [`${r('1')(16)}.2.3.4`, `${r('1')(16)}.2.3`],
    [`1.${r('2')(16)}.3.4`, `1.${r('2')(16)}.3`],
    [`1.2.${r('3')(16)}.4`, `1.2.${r('3')(16)}`],
    [`${r('1')(16)}.${r('2')(16)}.${r('3')(16)}`, `${r('1')(16)}.${r('2')(16)}.${r('3')(16)}`],
    [`1.2.3.${r('4')(252)}.5`, '1.2.3'],
    [`1.2.3.${r('4')(1024)}`, '1.2.3'],
    [`${r('1')(17)}.4.7.4`, '4.7.4'],
    [10, '10.0.0'],
    ['1.2.3/a/b/c/2.3.4', '2.3.4', { rtl: true }],
    ['1.2.3.4.5.6', '4.5.6', { rtl: true }],
    ['1.2.3.4.5/6', '6.0.0', { rtl: true }],
    ['1.2.3.4./6', '6.0.0', { rtl: true }],
    ['1.2.3.4/6', '6.0.0', { rtl: true }],
    ['1.2.3./6', '6.0.0', { rtl: true }],
    ['1.2.3/6', '6.0.0', { rtl: true }],
    ['1.2.3.4', '2.3.4', { rtl: true }],
    ['1.2.3.4xyz', '2.3.4', { rtl: true }],
    ['1-rc.5', '1.0.0-rc.5', { includePrerelease: true }],
    ['1.2-rc.5', '1.2.0-rc.5', { includePrerelease: true }],
    ['1.2.3-rc.5', '1.2.3-rc.5', { includePrerelease: true }],
    ['1.2.3-rc.5/a', '1.2.3-rc.5', { includePrerelease: true }],
    ['1.2.3.4-rc.5', '1.2.3', { includePrerelease: true }],
    ['1.2.3.4+rev.6', '1.2.3', { includePrerelease: true }],
    ['1+rev.3', '1.0.0+rev.3', { includePrerelease: true }],
    ['1.2+rev.3', '1.2.0+rev.3', { includePrerelease: true }],
    ['1.2.3+rev.3', '1.2.3+rev.3', { includePrerelease: true }],
    ['1.2.3-rc.5+rev.3', '1.2.3-rc.5+rev.3', { includePrerelease: true }],
    ['1.2.3-rc.5/a+rev.3', '1.2.3-rc.5', { includePrerelease: true }],
    ['1.2.3-rc.5+rev.3/a', '1.2.3-rc.5+rev.3', { includePrerelease: true }],
    ['1.2.3.4-rc.5+rev.6', '1.2.3', { includePrerelease: true }],
    ['1.2.3-rc.5', '1.2.3', { includePrerelease: false }],
    ['1.2.3.4-rc.5', '2.3.4-rc.5', { rtl: true, includePrerelease: true }],
    ['1.2.3.4+rev.6', '2.3.4+rev.6', { rtl: true, includePrerelease: true }],
  ]) {
    test(`coerce(${JSON.stringify(input).slice(0, 40)}${options ? `, ${JSON.stringify(options)}` : ''})`, () => {
      const coerced = coerce(input, options)
      assert.ok(coerced)
      assert.equal(coerced.compare(parse(expected)), 0)
      assert.equal(coerced.version, valid(expected))
    })
  }
})

test('coerce with invalid options', () => {
  assert.equal(coerce('1.2.3', { includePrerelease: true, loose: false }).version, '1.2.3')
  assert.equal(coerce('', { rtl: true }), null)
})
