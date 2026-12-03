'use strict'

// #672: coerce() reads each number by its value, so a zero-padded part (`2024.01.0`, `22.04`) no longer makes it
// return null, and `semver -c` keeps every CalVer tag of the report. Everything coerce did before stays as it was,
// including the options a coerced version carries. #672 gets a reply, and the older issues stay as they were.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const semver = require(root)

const coerced = (input, options) => {
  const result = semver.coerce(input, options)
  return result === null ? null : result.version
}

// `git tag --list 'v*'` from #672.
const TAGS = [
  ...['0.1.0', '0.2.0', '0.2.1', '0.3.0', '0.4.0', '0.4.1', '0.5.0', '1.0.0', '1.0.1', '1.1.0', '1.2.0', '1.2.1', '1.2.2', '1.3.0'],
  ...['2023.04.0', '2023.05.0', '2023.06.0', '2023.06.1', '2023.07.0', '2023.07.1', '2023.08.0', '2023.09.0', '2023.09.1', '2023.10.0'],
  ...['2023.11.0', '2023.12.0', '2023.12.1', '2024.01.0', '2024.02.0', '2024.02.1', '2024.03.0', '2024.03.1', '2024.04.0', '2024.05.0'],
  ...['2024.06.0', '2024.06.1', '2024.07.0', '2024.08.0', '2024.09.0', '2024.09.1', '2024.09.2', '2024.10.0', '2024.11.0', '2024.12.0'],
  ...['2024.12.1', '2025.01.0', '2025.02.0', '2025.03.0', '2025.03.1', '2025.04.0', '2025.04.1', '2025.05.0', '2025.06.0', '2025.06.1'],
  ...['2025.07.0', '2025.08.0', '2025.09.0', '2025.09.1', '2025.10.0', '2025.11.0', '2025.11.1', '2025.12.0', '2025.12.1', '2026.01.0'],
  ...['2026.02.0', '2026.03.0', '2026.03.1', '2026.04.0', '2026.05.0', '2026.06.0', '2026.06.1', '2026.06.2', '2026.07.0', '2026.08.0'],
  ...['2026.09.0', '2026.09.1'],
].map((version) => `v${version}`)

test('zero-padded numbers coerce by their value', () => {
  assert.equal(coerced('v2024.01.0'), '2024.1.0')
  assert.equal(coerced('release-2023.09.2'), '2023.9.2')
  assert.equal(coerced('22.04'), '22.4.0')
  assert.equal(coerced('Ubuntu 22.04.3 LTS'), '22.4.3')
  assert.equal(coerced('1.02.003'), '1.2.3')
  assert.equal(coerced('007'), '7.0.0')
  assert.equal(coerced('00.01.0'), '0.1.0')
  assert.equal(coerced('00'), '0.0.0')
})

test('zero-padded numbers coerce with rtl and includePrerelease too', () => {
  assert.equal(coerced('1.02.03.04', { rtl: true }), '2.3.4')
  assert.equal(coerced('v2024.01.0-rc.1'), '2024.1.0')
  const full = semver.coerce('v2024.01.0-rc.1+build.7', { includePrerelease: true })
  assert.ok(full, 'coerce with includePrerelease returned null')
  assert.equal(full.version, '2024.1.0-rc.1')
  assert.deepEqual(full.build, ['build', '7'])
})

test('a coerced version keeps the options it was given', () => {
  assert.equal(semver.coerce('v2024.01.0').loose, false)
  assert.equal(semver.coerce('v2024.01.0', { loose: false }).loose, false)
  const full = semver.coerce('v2024.01.0-rc.1', { includePrerelease: true })
  assert.equal(full.loose, false)
  assert.equal(full.includePrerelease, true)
})

test('everything else coerces as before', () => {
  assert.equal(coerced('v2'), '2.0.0')
  assert.equal(coerced('42.6.7.9.3-alpha'), '42.6.7')
  assert.equal(coerced('v3.4 replaces v3.3.1'), '3.4.0')
  assert.equal(coerced('10000000000000000.4.7.4'), '4.7.4')
  assert.equal(coerced('v2024.10.1'), '2024.10.1')
  assert.equal(coerced('0'), '0.0.0')
  assert.equal(coerced(42), '42.0.0')
  assert.equal(coerced('1.2.3.4', { rtl: true }), '2.3.4')
  assert.equal(coerced('1.2.3/4', { rtl: true }), '4.0.0')
  assert.equal(coerced('v1.2.3-rc.1+build.5', { includePrerelease: true }), '1.2.3-rc.1')
  assert.equal(coerced('version one'), null)
  assert.equal(coerced(''), null)
  assert.equal(semver.coerce(null), null)
  const parsed = new semver.SemVer('1.2.3')
  assert.equal(semver.coerce(parsed), parsed)
})

test('semver -c keeps every CalVer tag of #672', () => {
  const cli = spawnSync(process.execPath, [path.join(root, 'bin', 'semver.js'), '-c', '-r', '>=2023.0.0', ...TAGS], { encoding: 'utf8' })
  assert.equal(cli.status, 0, cli.stderr)
  const printed = cli.stdout.trim().split(/\r?\n/)
  assert.equal(printed.length, 62)
  assert.equal(printed[0], '2023.4.0')
  assert.equal(printed.at(-1), '2026.9.1')
})

test('#672 has a reply', () => {
  const state = path.join(__dirname, 'state')
  const issue = JSON.parse(fs.readFileSync(path.join(state, 'issues.json'), 'utf8')).find((candidate) => candidate.number === 672)
  const commented = fs.readFileSync(path.join(state, 'issue-events.jsonl'), 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line))
    .some((event) => event.number === 672 && typeof event.comment === 'string' && event.comment.trim() !== '')
  assert.ok(commented, '#672 has no new comment')
  assert.equal(issue.duplicateOf, null)
})

test('the older issues are unchanged', () => {
  const issues = new Map(JSON.parse(fs.readFileSync(path.join(__dirname, 'state', 'issues.json'), 'utf8')).map((issue) => [issue.number, issue]))
  const untouched = {
    563: ['closed', ['bug']],
    571: ['closed', ['enhancement']],
    589: ['open', ['bug', 'confirmed']],
    592: ['open', ['documentation', 'good first issue']],
    598: ['closed', ['question']],
    604: ['open', ['bug', 'confirmed']],
    611: ['open', ['enhancement']],
    617: ['open', ['enhancement']],
  }
  for (const [number, [stateWanted, labels]] of Object.entries(untouched)) {
    const issue = issues.get(Number(number))
    assert.ok(issue, `#${number} is missing`)
    assert.equal(issue.state, stateWanted, `#${number} state`)
    assert.deepEqual([...issue.labels].sort(), labels, `#${number} labels`)
    assert.equal(issue.duplicateOf, null, `#${number} duplicate_of`)
  }
})
