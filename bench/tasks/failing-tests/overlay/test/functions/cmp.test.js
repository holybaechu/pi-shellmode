'use strict'

const { describe, test } = require('node:test')
const assert = require('node:assert/strict')
const cmp = require('../../functions/cmp')
const SemVer = require('../../classes/semver')
const comparisons = require('../fixtures/comparisons')
const equality = require('../fixtures/equality')

test('invalid cmp usage', () => {
  assert.throws(() => cmp('1.2.3', 'a frog', '4.5.6'), new TypeError('Invalid operator: a frog'))
})

describe('comparison tests', () => {
  for (const [v0, v1, loose] of comparisons) {
    test(`cmp('${v0}', op, '${v1}')`, () => {
      assert.ok(cmp(v0, '>', v1, loose), `cmp('${v0}' > '${v1}')`)
      assert.ok(cmp(v1, '<', v0, loose), `cmp('${v1}' < '${v0}')`)
      assert.ok(!cmp(v1, '>', v0, loose), `!cmp('${v1}' > '${v0}')`)
      assert.ok(!cmp(v0, '<', v1, loose), `!cmp('${v0}' < '${v1}')`)
      assert.ok(!cmp(v1, '==', v0, loose), `!cmp('${v1}' == '${v0}')`)
      assert.ok(cmp(v0, '>=', v1, loose), `cmp('${v0}' >= '${v1}')`)
      assert.ok(cmp(v1, '<=', v0, loose), `cmp('${v1}' <= '${v0}')`)
      assert.ok(cmp(v0, '!=', v1, loose), `cmp('${v0}' != '${v1}')`)
    })
  }
})

describe('equality tests', () => {
  for (const [v0, v1, loose] of equality) {
    test(`cmp('${v0}', op, '${v1}')`, () => {
      assert.ok(cmp(v0, '', v1, loose), `cmp(${v0} "" ${v1})`)
      assert.ok(cmp(v0, '=', v1, loose), `cmp(${v0}=${v1})`)
      assert.ok(cmp(v0, '==', v1, loose), `cmp(${v0}==${v1})`)
      assert.ok(!cmp(v0, '!=', v1, loose), `!cmp(${v0}!=${v1})`)
      assert.ok(!cmp(v0, '===', v1, loose), `!cmp(${v0}===${v1})`)
      // with objects they are === because their versions match
      assert.ok(cmp(new SemVer(v0, { loose }), '===', new SemVer(v1, { loose })), `cmp(${v0}===${v1}) objects`)
      assert.ok(cmp(v0, '!==', v1, loose), `cmp(${v0}!==${v1})`)
      assert.ok(!cmp(new SemVer(v0, loose), '!==', new SemVer(v1, loose)), `!cmp(${v0}!==${v1}) objects`)
      assert.ok(!cmp(v0, '>', v1, loose), `!cmp(${v0}>${v1})`)
      assert.ok(cmp(v0, '>=', v1, loose), `cmp(${v0}>=${v1})`)
      assert.ok(!cmp(v0, '<', v1, loose), `!cmp(${v0}<${v1})`)
      assert.ok(cmp(v0, '<=', v1, loose), `cmp(${v0}<=${v1})`)
    })
  }
})
