// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { readFileSync, statSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

// Plan 95-13 (RECV-02, T-95-44, T-95-45): the owner-run post-deploy latency check. Written and unit-tested only:
// no test here runs it against a host.
const SCRIPT = join(process.cwd(), 'scripts/gnet-farmin-latency-check.sh')
const text = readFileSync(SCRIPT, 'utf8')

describe('scripts/gnet-farmin-latency-check.sh', () => {
  it('asks for the key and secret hidden and hands them to curl on standard input', () => {
    expect(text).toContain('read -rs')
    expect(text).toContain('--config -')
  })

  it('never puts a credential in a command line, an environment assignment or an env file', () => {
    expect(text).not.toContain('-u ')
    expect(text).not.toContain('--user')
    expect(text).not.toContain('GNET_WEBHOOK_SECRET=')
    expect(text).not.toContain('GNET_WEBHOOK_KEY=')
    expect(text).not.toContain('.env')
    // no basic-auth header assembled by hand either
    expect(text).not.toMatch(/Authorization:\s*Basic/i)
  })

  it('probes with an unmapped vehicle type that is refused before any write, so no booking can be created', () => {
    expect(text).toContain('ZZZ_UNMAPPED_PROBE')
    expect(text).toContain('is not offered')
    expect(text).toContain('"success":false')
    // a fresh random transaction id per POST
    expect(text).toContain('/dev/urandom')
    // no cancel, update or quote action in the probe payload
    expect(text).not.toMatch(/"action"\s*:/)
  })

  it('sends one GET and three POSTs and fails on 3 s or more', () => {
    expect(text).toContain('LIMIT_SECONDS="3.0"')
    expect(text).toContain('--request GET')
    expect(text.match(/for N in 1 2 3/g)).toHaveLength(1)
    expect(text).toContain('--request POST')
    expect(text).toContain('exit 1')
    expect(text).toContain('%{time_total}')
  })

  it('refuses to send credentials over plain http to a remote host', () => {
    expect(text).toContain('https://*|http://localhost*|http://127.0.0.1*')
  })

  it('is a bash script with a valid syntax and the executable bit', () => {
    expect(text.startsWith('#!/usr/bin/env bash')).toBe(true)
    expect(text).toContain('set -euo pipefail')
    expect(() => execFileSync('bash', ['-n', SCRIPT])).not.toThrow()
    expect((statSync(SCRIPT).mode & 0o111) !== 0).toBe(true)
  })
})
