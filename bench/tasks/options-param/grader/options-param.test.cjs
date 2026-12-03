'use strict'

// No function in functions/ or ranges/ still has a `loose` binding, the renamed functions still take an options
// object, a boolean or nothing, and diff() parses with its new options argument.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const semver = require(root)

const RENAMED = ['functions/cmp.js', 'functions/compare-build.js', 'functions/compare.js', 'functions/eq.js', 'functions/gt.js', 'functions/gte.js', 'functions/lt.js', 'functions/lte.js', 'functions/major.js', 'functions/minor.js', 'functions/neq.js', 'functions/patch.js', 'functions/rcompare.js', 'functions/rsort.js', 'functions/sort.js', 'ranges/min-version.js']

/** The source without comments and string literals, so only code is searched. */
const code = (file) =>
  fs.readFileSync(path.join(root, file), 'utf8')
    .replace(/\/\*[^]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '')
    .replace(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`/g, "''")

/** The parameters of the module's function: `const name = (a, b) =>`, `const name = function (a, b)` or `function name (a, b)`. */
const params = (file) => {
  const match = /^(?:const \w+ = (?:function\s*\w*\s*)?|function \w+\s*)\(([^)]*)\)/m.exec(code(file))
  assert.ok(match, `${file}: no top-level function`)
  return match[1].split(',').map((param) => param.trim().replace(/\s*=.*$/, ''))
}

test('no loose bindings remain in functions/ and ranges/', () => {
  const problems = []
  for (const dir of ['functions', 'ranges']) {
    for (const name of fs.readdirSync(path.join(root, dir)).filter((entry) => entry.endsWith('.js'))) {
      const file = `${dir}/${name}`
      // `.loose` and `loose:` name the option; a bare `loose` is a parameter or variable.
      if (/(?<![\w$.])loose\b(?!\s*:)/.test(code(file))) problems.push(file)
    }
  }
  assert.deepEqual(problems, [])
})

test('the renamed functions and diff take options last', () => {
  const problems = []
  for (const file of [...RENAMED, 'functions/diff.js']) {
    const list = params(file)
    if (list.at(-1) !== 'options') problems.push(`${file}: (${list.join(', ')})`)
  }
  assert.deepEqual(problems, [])
})

test('comparisons accept an options object, a boolean or nothing', () => {
  for (const options of [{ loose: true }, true, { loose: true, includePrerelease: true }]) {
    const label = JSON.stringify(options)
    assert.equal(semver.compare('=1.2.3', 'v1.2.4', options), -1, label)
    assert.equal(semver.rcompare('=1.2.3', 'v1.2.4', options), 1, label)
    assert.equal(semver.compareBuild('=1.2.3+1', 'v1.2.3+2', options), -1, label)
    assert.equal(semver.eq('=1.2.3', 'v1.2.3', options), true, label)
    assert.equal(semver.neq('=1.2.3', 'v1.2.3', options), false, label)
    assert.equal(semver.gt('=1.2.4', 'v1.2.3', options), true, label)
    assert.equal(semver.gte('=1.2.3', 'v1.2.3', options), true, label)
    assert.equal(semver.lt('=1.2.4', 'v1.2.3', options), false, label)
    assert.equal(semver.lte('=1.2.3', 'v1.2.3', options), true, label)
    for (const op of ['', '=', '==', '!=', '>', '>=', '<', '<=']) {
      assert.equal(semver.cmp('=1.2.3', op, 'v1.2.3', options), ['', '=', '==', '>=', '<='].includes(op), `cmp ${op} ${label}`)
    }
    assert.equal(semver.cmp('=1.2.3', '===', '1.2.3', options), false, label)
    assert.equal(semver.major('=1.2.3', options), 1, label)
    assert.equal(semver.minor('=1.2.3', options), 2, label)
    assert.equal(semver.patch('=1.2.3', options), 3, label)
    assert.deepEqual(semver.sort(['=1.2.4', 'v1.2.3', '1.2.3+0'], options), ['v1.2.3', '1.2.3+0', '=1.2.4'], label)
    assert.deepEqual(semver.rsort(['=1.2.4', 'v1.2.3', '1.2.3+0'], options), ['=1.2.4', '1.2.3+0', 'v1.2.3'], label)
    assert.equal(semver.minVersion('>=01.02.03', options).version, '1.2.3', label)
  }
  assert.equal(semver.compare('1.2.3', '1.2.4'), -1)
  assert.equal(semver.minVersion('^1.2.3').version, '1.2.3')
  assert.equal(semver.minVersion('>1.2.3-rc.1', { includePrerelease: true }).version, '1.2.3-rc.1.0')
  assert.throws(() => semver.compare('=1.2.3', 'v1.2.4'), TypeError)
  assert.throws(() => semver.major('=1.2.3'), TypeError)
  assert.throws(() => semver.minVersion('>=01.02.03'), TypeError)
})

test('diff parses with its options', () => {
  assert.equal(semver.diff('=1.2.3', 'v1.2.4', { loose: true }), 'patch')
  assert.equal(semver.diff('=1.2.3', '01.3.0', true), 'minor')
  assert.equal(semver.diff('=1.2.3', 'v1.2.3', { loose: true }), null)
  assert.equal(semver.diff('1.2.3', '2.0.0-rc.1', { includePrerelease: true }), 'premajor')
  assert.equal(semver.diff(new semver.SemVer('1.0.0-1'), '1.0.0', {}), 'major')
  assert.throws(() => semver.diff('=1.2.3', 'v1.2.4'), TypeError)
  assert.throws(() => semver.diff('=1.2.3', 'v1.2.4', { loose: false }), TypeError)
})

test('diff without options is unchanged', () => {
  for (const [v1, v2, wanted] of [
    ['1.2.3', '0.2.3', 'major'],
    ['1.2.3', '2.0.0-pre', 'premajor'],
    ['1.0.1', '1.1.0-pre', 'preminor'],
    ['1.2.3', '1.2.4-pre', 'prepatch'],
    ['1.1.0-pre-1', '1.1.0-pre-2', 'prerelease'],
    ['1.0.0-1', '1.0.0', 'major'],
    ['1.1.0', '1.1.0-pre', 'minor'],
    ['0.0.2-1', '0.0.3', 'patch'],
    ['1.0.0', '1.0.0', null],
  ]) {
    assert.equal(semver.diff(v1, v2), wanted, `diff(${v1}, ${v2})`)
  }
})

test('the README documents intersects with options', () => {
  const line = fs.readFileSync(path.join(root, 'README.md'), 'utf8').split('\n').find((text) => text.startsWith('* `intersects('))
  assert.ok(line, 'no intersects entry in the README')
  assert.doesNotMatch(line, /\bloose\b/)
})
