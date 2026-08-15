import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { SessionWriteLease } from '@deepseek-ai/dsh-session-persistence'
import {
  acquireJsonlWriteLease,
  inspectJsonlWriteAccess,
  type JsonlWriteLeaseSpec,
} from '../src/write-lease.ts'

const roots: string[] = []

async function freshDirectory(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-write-lease-'))
  roots.push(root)
  return root
}

function spec(
  directory: string,
  owner: 'web' | 'desktop',
  now: () => number,
  pidExists: (pid: number) => boolean | undefined,
): JsonlWriteLeaseSpec {
  return {
    directory,
    sessionId: SessionId('lease-session'),
    owner,
    heartbeatMs: 2_000,
    staleAfterMs: 15_000,
    now,
    pidExists,
  }
}

afterEach(async () => {
  vi.useRealTimers()
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

describe('JSONL write lease', () => {
  it('allows one owner, reports its surface, and becomes available after release', async () => {
    const directory = await freshDirectory()
    const now = () => 1_000
    const pidExists = () => true
    const first = await acquireJsonlWriteLease(spec(directory, 'web', now, pidExists))

    await expect(acquireJsonlWriteLease(spec(directory, 'desktop', now, pidExists)))
      .rejects.toMatchObject({ sessionId: 'lease-session', owner: 'web' })
    await expect(inspectJsonlWriteAccess(spec(directory, 'desktop', now, pidExists)))
      .resolves.toEqual({ state: 'in-use', owner: 'web' })

    first.release()
    await expect(inspectJsonlWriteAccess(spec(directory, 'desktop', now, pidExists)))
      .resolves.toEqual({ state: 'available' })
  })

  it('reclaims only when the heartbeat is stale and the recorded pid is absent', async () => {
    const directory = await freshDirectory()
    let now = 1_000
    const first = await acquireJsonlWriteLease(spec(directory, 'web', () => now, () => true))
    now = 16_001

    const second = await acquireJsonlWriteLease(spec(directory, 'desktop', () => now, () => false))
    await expect(inspectJsonlWriteAccess(spec(directory, 'desktop', () => now, () => true)))
      .resolves.toEqual({ state: 'in-use', owner: 'desktop' })

    // The old handle remains open but its token path is no longer the new lease.
    first.release()
    await expect(inspectJsonlWriteAccess(spec(directory, 'web', () => now, () => true)))
      .resolves.toEqual({ state: 'in-use', owner: 'desktop' })
    second.release()
  })

  it('does not reclaim a stale heartbeat while the recorded pid still exists', async () => {
    const directory = await freshDirectory()
    let now = 1_000
    const first = await acquireJsonlWriteLease(spec(directory, 'web', () => now, () => true))
    now = 16_001

    await expect(acquireJsonlWriteLease(spec(directory, 'desktop', () => now, () => true)))
      .rejects.toMatchObject({ sessionId: 'lease-session', owner: 'web' })
    first.release()
  })

  it('keeps the exact fifteen-second boundary active and treats unknown pid state as active', async () => {
    const directory = await freshDirectory()
    let now = 1_000
    const first = await acquireJsonlWriteLease(spec(directory, 'web', () => now, () => undefined))
    now = 16_000

    await expect(acquireJsonlWriteLease(spec(directory, 'desktop', () => now, () => false)))
      .rejects.toMatchObject({ sessionId: 'lease-session', owner: 'web' })
    first.release()
  })

  it('updates the owned candidate mtime on the two-second heartbeat', async () => {
    vi.useFakeTimers()
    const directory = await freshDirectory()
    let now = 1_000
    const lease = await acquireJsonlWriteLease(spec(directory, 'web', () => now, () => true))
    const beforeName = (await readdir(directory))[0]
    if (beforeName === undefined) throw new Error('lease candidate was not created')
    const before = await stat(join(directory, beforeName))

    now = 3_000
    vi.advanceTimersByTime(2_000)
    const after = await stat(join(directory, beforeName))
    expect(after.mtimeMs).toBeGreaterThan(before.mtimeMs)
    lease.release()
  })

  it('elects one winner when two owners contend concurrently', async () => {
    const directory = await freshDirectory()
    const now = () => 1_000
    const pidExists = () => true
    const results = await Promise.allSettled([
      acquireJsonlWriteLease(spec(directory, 'web', now, pidExists)),
      acquireJsonlWriteLease(spec(directory, 'desktop', now, pidExists)),
    ])

    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter(result => result.status === 'rejected')).toHaveLength(1)
    const winner = results.find((result): result is PromiseFulfilledResult<SessionWriteLease> => result.status === 'fulfilled')
    winner?.value.release()
  })

  it('keeps malformed candidates conservatively occupied', async () => {
    const directory = await freshDirectory()
    await mkdir(directory, { recursive: true })
    await writeFile(join(directory, `${'a'.repeat(32)}.json`), '{not-json\n', { mode: 0o600 })

    await expect(acquireJsonlWriteLease(spec(directory, 'desktop', () => 16_001, () => false)))
      .rejects.toMatchObject({ sessionId: 'lease-session', owner: 'unknown' })
  })

  it('removes its candidate when cancellation arrives after creation', async () => {
    const directory = await freshDirectory()
    let checks = 0
    const signal = {
      throwIfAborted(): void {
        checks += 1
        if (checks === 3) throw new Error('cancelled after candidate creation')
      },
    } as AbortSignal

    await expect(acquireJsonlWriteLease({
      ...spec(directory, 'web', () => 1_000, () => true),
      signal,
    })).rejects.toThrow('cancelled after candidate creation')
    expect(await readdir(directory)).toHaveLength(0)
  })
})
