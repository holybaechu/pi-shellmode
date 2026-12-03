'use strict'

const { describe, test } = require('node:test')
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const path = require('node:path')

const bin = path.resolve(__dirname, '../../bin/semver.js')
const run = (args) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, [bin, ...args], { encoding: 'utf8' })
  return { code: status, out: stdout.trim(), err: stderr.trim() }
}

describe('cli', () => {
  for (const [args, code, out] of [
    [['1.2.3', '-i', 'minor'], 0, '1.3.0'],
    [['1.2.3', '-i', 'premajor', '--preid', 'beta'], 0, '2.0.0-beta.0'],
    [['1.2.3-beta.1', '-i', 'prerelease'], 0, '1.2.3-beta.2'],
    [['1.2.3-beta.1', '-i', 'release'], 0, '1.2.3'],
    [['1.2.3', '-i', 'prerelease', '--preid', 'rc', '-n', '1'], 0, '1.2.4-rc.1'],
    [['1.2.3', '-i', 'prerelease', '--preid', 'rc', '-n', 'false'], 0, '1.2.4-rc'],
    [['1.2.3', '2.0.0', '0.9.0'], 0, '0.9.0\n1.2.3\n2.0.0'],
    [['1.2.3', '2.0.0', '0.9.0', '--rev'], 0, '2.0.0\n1.2.3\n0.9.0'],
    [['1.2.3', '2.0.0', '-r', '^1'], 0, '1.2.3'],
    [['1.2.3', '2.0.0', '-r', '^3'], 1, ''],
    [['1.2.3-beta', '-r', '^1', '-p'], 0, '1.2.3-beta'],
    [['1.2.3-beta', '-r', '^1'], 1, ''],
    [['=1.2.3', '-l'], 0, '1.2.3'],
    [['not-a-version'], 1, ''],
    [['1.2', '-c'], 0, '1.2.0'],
    [['1.2.3.4', '-c', '--rtl'], 0, '2.3.4'],
  ]) {
    test(args.join(' '), () => {
      const result = run(args)
      assert.equal(result.code, code, result.err)
      assert.equal(result.out, out)
    })
  }
})

test('help output', () => {
  const result = run([])
  assert.equal(result.code, 0)
  assert.match(result.out, /^SemVer \d+\.\d+\.\d+/)
  assert.match(result.out, /Usage: semver \[options\] <version>/)
})
