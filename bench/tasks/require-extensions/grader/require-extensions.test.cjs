'use strict'

// Every relative require names an existing file with its extension, no module moved, and the
// package still loads with the same exports and a working CLI.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const root = path.resolve(__dirname, '..')

const MODULES = ['bin/semver.js', 'classes/comparator.js', 'classes/index.js', 'classes/range.js', 'classes/semver.js', 'functions/clean.js', 'functions/cmp.js', 'functions/coerce.js', 'functions/compare-build.js', 'functions/compare-loose.js', 'functions/compare.js', 'functions/diff.js', 'functions/eq.js', 'functions/gt.js', 'functions/gte.js', 'functions/inc.js', 'functions/lt.js', 'functions/lte.js', 'functions/major.js', 'functions/minor.js', 'functions/neq.js', 'functions/parse.js', 'functions/patch.js', 'functions/prerelease.js', 'functions/rcompare.js', 'functions/rsort.js', 'functions/satisfies.js', 'functions/sort.js', 'functions/valid.js', 'index.js', 'internal/constants.js', 'internal/debug.js', 'internal/identifiers.js', 'internal/lrucache.js', 'internal/parse-options.js', 'internal/re.js', 'preload.js', 'ranges/gtr.js', 'ranges/intersects.js', 'ranges/ltr.js', 'ranges/max-satisfying.js', 'ranges/min-satisfying.js', 'ranges/min-version.js', 'ranges/outside.js', 'ranges/simplify.js', 'ranges/subset.js', 'ranges/to-comparators.js', 'ranges/valid.js']

const EXPORTS = ['Comparator', 'RELEASE_TYPES', 'Range', 'SEMVER_SPEC_VERSION', 'SemVer', 'clean', 'cmp', 'coerce', 'compare', 'compareBuild', 'compareIdentifiers', 'compareLoose', 'diff', 'eq', 'gt', 'gte', 'gtr', 'inc', 'intersects', 'lt', 'lte', 'ltr', 'major', 'maxSatisfying', 'minSatisfying', 'minVersion', 'minor', 'neq', 'outside', 'parse', 'patch', 'prerelease', 'rcompare', 'rcompareIdentifiers', 're', 'rsort', 'satisfies', 'simplifyRange', 'sort', 'src', 'subset', 'toComparators', 'tokens', 'valid', 'validRange']

const REQUIRE = /\brequire\s*\(\s*(['"`])([^'"`]+)\1\s*\)/g

test('every module is still where it was', () => {
  const missing = MODULES.filter((file) => !fs.existsSync(path.join(root, file)))
  assert.deepEqual(missing, [])
})

test('every relative require names an existing file with its extension', () => {
  const problems = []
  for (const file of MODULES) {
    const source = fs.readFileSync(path.join(root, file), 'utf8')
    for (const [, , spec] of source.matchAll(REQUIRE)) {
      if (!spec.startsWith('./') && !spec.startsWith('../')) continue
      const target = path.resolve(path.dirname(path.join(root, file)), spec)
      if (!/\.(c?js|json)$/.test(spec)) problems.push(`${file}: ${spec} has no extension`)
      else if (!fs.existsSync(target) || !fs.statSync(target).isFile()) problems.push(`${file}: ${spec} is not a file`)
    }
  }
  assert.deepEqual(problems, [])
})

test('every module loads and the package exports are unchanged', () => {
  for (const file of MODULES) {
    if (file !== 'bin/semver.js') require(path.join(root, file))
  }
  assert.deepEqual(Object.keys(require(root)).sort(), EXPORTS)
  assert.equal(require(path.join(root, 'preload.js')), require(root))
})

test('the CLI still runs', () => {
  const result = spawnSync(process.execPath, [path.join(root, 'bin', 'semver.js'), '1.2.3', '-i', 'minor'], { encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.trim(), '1.3.0')
})
