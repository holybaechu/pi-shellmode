'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { src, re, safeRe, safeSrc, t } = require('../../internal/re')
const semver = require('../../')

test('has a list of src, re, and tokens', () => {
  assert.equal(typeof src, 'object')
  assert.equal(typeof re, 'object')
  assert.equal(typeof t, 'object')
  for (const i in src) {
    assert.equal(typeof src[i], 'string')
  }
  for (const i in safeSrc) {
    assert.equal(typeof safeSrc[i], 'string')
  }
  for (const i in re) {
    assert.ok(re[i] instanceof RegExp)
  }
  for (const i in safeRe) {
    assert.ok(safeRe[i] instanceof RegExp)
  }
  for (const i in t) {
    assert.equal(typeof t[i], 'number')
  }
})

test('safeRe has no unbounded whitespace', () => {
  for (const i in safeSrc) {
    assert.ok(!/\\s[*+]/.test(safeSrc[i]), `safeSrc[${i}] = ${safeSrc[i]}`)
  }
})

test('the package exports the same tokens', () => {
  assert.equal(semver.re, re)
  assert.equal(semver.src, src)
  assert.equal(semver.tokens, t)
})
