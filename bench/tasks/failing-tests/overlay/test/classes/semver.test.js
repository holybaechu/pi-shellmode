'use strict'

const { describe, test } = require('node:test')
const assert = require('node:assert/strict')
const SemVer = require('../../classes/semver')
const increments = require('../fixtures/increments')
const comparisons = require('../fixtures/comparisons')
const equality = require('../fixtures/equality')
const invalidVersions = require('../fixtures/invalid-versions')
const validVersions = require('../fixtures/valid-versions')

describe('valid versions', () => {
  for (const [v, major, minor, patch, prerelease, build] of validVersions) {
    test(v, () => {
      const s = new SemVer(v)
      assert.equal(s.major, major)
      assert.equal(s.minor, minor)
      assert.equal(s.patch, patch)
      assert.deepEqual(s.prerelease, prerelease)
      assert.deepEqual(s.build, build)
      assert.equal(s.raw, v)
    })
  }
})

describe('comparisons', () => {
  for (const [v0, v1, opt] of comparisons) {
    test(`${v0} > ${v1}`, () => {
      const s0 = new SemVer(v0, opt)
      const s1 = new SemVer(v1, opt)
      assert.equal(s0.compare(s1), 1)
      assert.equal(s0.compare(v1), 1)
      assert.equal(s1.compare(s0), -1)
      assert.equal(s1.compare(v0), -1)
      assert.equal(s0.compare(v0), 0)
      assert.equal(s1.compare(v1), 0)
    })
  }
})

describe('equality', () => {
  for (const [v0, v1, loose] of equality) {
    test(`${v0} == ${v1}`, () => {
      const s0 = new SemVer(v0, loose)
      const s1 = new SemVer(v1, loose)
      assert.equal(s0.compare(s1), 0)
      assert.equal(s1.compare(s0), 0)
      assert.equal(s0.compare(v1), 0)
      assert.equal(s1.compare(v0), 0)
      assert.equal(s0.compareMain(s1), 0)
      assert.equal(s1.compareMain(s0), 0)
      assert.equal(s0.comparePre(s1), 0)
      assert.equal(s1.comparePre(s0), 0)
    })
  }
})

describe('toString equals parsed version', () => {
  for (const [v] of validVersions) {
    test(v, () => {
      assert.equal(String(new SemVer(v)), new SemVer(v).version)
    })
  }
})

describe('throws when presented with garbage', () => {
  for (const [v, msg, opts] of invalidVersions) {
    test(String(msg), () => {
      assert.throws(() => new SemVer(v, opts))
    })
  }
})

test('return SemVer arg to ctor if options match', () => {
  const s = new SemVer('1.2.3', { loose: true, includePrerelease: true })
  assert.equal(new SemVer(s, { loose: true, includePrerelease: true }), s)
  const loose = new SemVer(s, { loose: true })
  assert.notEqual(loose, s)
  assert.equal(loose.version, '1.2.3')
})

describe('incrementing', () => {
  for (const [version, inc, expect, options, id, base] of increments) {
    test(`${version} ${inc} ${id || ''}${base ? ` ${base}` : ''}`.trim(), () => {
      if (expect === null) {
        assert.throws(() => new SemVer(version, options).inc(inc, id, base))
      } else {
        const incremented = new SemVer(version, options).inc(inc, id, base)
        assert.equal(incremented.version, expect)
        if (incremented.build.length) {
          assert.equal(incremented.raw, `${expect}+${incremented.build.join('.')}`)
        } else {
          assert.equal(incremented.raw, expect)
        }
      }
    })
  }
})

test('invalid version numbers', () => {
  for (const v of ['1.2.3.4', 'NOT VALID', 1.2, null, 'Infinity.NaN.Infinity']) {
    assert.throws(() => new SemVer(v), TypeError)
  }
})

test('incrementing with an invalid release type throws', () => {
  assert.throws(() => new SemVer('1.2.3').inc('fake'), {
    name: 'Error',
    message: 'invalid increment argument: fake',
  })
})

test('compareBuild', () => {
  const noBuild = new SemVer('1.0.0')
  const build0 = new SemVer('1.0.0+0')
  const build1 = new SemVer('1.0.0+1')
  const buildAlpha = new SemVer('1.0.0+build.alpha')
  const buildBeta = new SemVer('1.0.0+build.beta')
  assert.equal(noBuild.compareBuild(build0), -1)
  assert.equal(build0.compareBuild(build0), 0)
  assert.equal(build0.compareBuild(noBuild), 1)
  assert.equal(build0.compareBuild('1.0.0+0.0'), -1)
  assert.equal(build0.compareBuild(build1), -1)
  assert.equal(buildAlpha.compareBuild(buildBeta), -1)
  assert.equal(buildBeta.compareBuild(buildAlpha), 1)
  assert.equal(buildBeta.compareBuild('1.0.0+build.beta'), 0)
})

test('compare main vs pre', () => {
  const s = new SemVer('1.2.3')
  assert.equal(s.compareMain('2.3.4'), -1)
  assert.equal(s.compareMain('1.2.4'), -1)
  assert.equal(s.compareMain('0.1.2'), 1)
  assert.equal(s.compareMain('1.2.2'), 1)
  assert.equal(s.compareMain('1.2.3-pre'), 0)

  const p = new SemVer('1.2.3-alpha.0.pr.1')
  assert.equal(p.comparePre('9.9.9-alpha.0.pr.1'), 0)
  assert.equal(p.comparePre('1.2.3'), -1)
  assert.equal(p.comparePre('1.2.3-alpha.0.pr.2'), -1)
  assert.equal(p.comparePre('1.2.3-alpha.0.2'), 1)
})

test('really big numeric prerelease value', () => {
  const r = new SemVer(`1.2.3-beta.${Number.MAX_SAFE_INTEGER}0`)
  assert.deepEqual(r.prerelease, ['beta', '90071992547409910'])
})
