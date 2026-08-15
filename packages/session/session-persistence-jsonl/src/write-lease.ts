/** Cross-process per-session writer leases for the JSONL backend. */

import { constants, closeSync, fstatSync, futimesSync, lstatSync, openSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import type { SessionId } from '@deepseek-ai/dsh-session'
import {
  SessionWriteLeaseConflictError,
  type SessionWriteAccess,
  type SessionWriteLease,
  type SessionWriterSurface,
} from '@deepseek-ai/dsh-session-persistence'

/** Configured writer surface; persisted records never use the diagnostic unknown value. */
export type JsonlWriteLeaseOwner = Exclude<SessionWriterSurface, 'unknown'>

/** Deployment settings for one JSONL writer surface. */
export interface JsonlWriteLeaseConfig {
  /** Surface that may publish and append sessions. */
  readonly owner: JsonlWriteLeaseOwner
  /** Interval at which the owning process refreshes its candidate file. */
  readonly heartbeatMs: number
  /** Age after which a candidate may be reclaimed when its PID is absent. */
  readonly staleAfterMs: number
}

/** Filesystem and timing inputs for one Session's lease directory. */
export interface JsonlWriteLeaseSpec extends JsonlWriteLeaseConfig {
  /** Directory containing this Session's token files. */
  readonly directory: string
  /** Session identity reported on lease conflicts. */
  readonly sessionId: SessionId
  /** Surface requesting the lease. */
  readonly owner: JsonlWriteLeaseOwner
  /** Heartbeat interval in milliseconds. */
  readonly heartbeatMs: number
  /** Duration after which a candidate may be reclaimed when its PID is absent. */
  readonly staleAfterMs: number
  /** Test seam for the wall clock; production uses `Date.now`. */
  readonly now?: () => number
  /** Test seam for process liveness; production uses `process.kill(pid, 0)`. */
  readonly pidExists?: (pid: number) => boolean | undefined
  /** Optional cancellation before filesystem work. */
  readonly signal?: AbortSignal
}

interface LeaseRecord {
  readonly version: 1
  readonly token: string
  readonly pid: number
  readonly owner: JsonlWriteLeaseOwner
}

interface LeaseCandidate {
  readonly filename: string
  readonly token: string
  readonly owner: SessionWriterSurface
  readonly pid: number | undefined
  readonly valid: boolean
  readonly mtimeMs: number
}

const TOKEN_FILENAME = /^[0-9a-f]{32}\.json$/u

/** Acquire one exclusive JSONL writer lease. */
export async function acquireJsonlWriteLease(spec: JsonlWriteLeaseSpec): Promise<SessionWriteLease> {
  validateSpec(spec)
  spec.signal?.throwIfAborted()
  await mkdir(spec.directory, { recursive: true, mode: 0o700 })
  spec.signal?.throwIfAborted()
  pruneDefinitelyDeadCandidates(spec)
  const occupied = firstActiveCandidate(spec)
  if (occupied !== undefined) throw conflict(spec, occupied.owner)

  const token = randomBytes(16).toString('hex')
  const filename = join(spec.directory, `${token}.json`)
  const fd = openSync(filename, constants.O_CREAT | constants.O_EXCL | constants.O_RDWR, 0o600)
  try {
    writeFileSync(fd, JSON.stringify({ version: 1, token, pid: process.pid, owner: spec.owner }) + '\n')
    touch(fd, spec)
    spec.signal?.throwIfAborted()
    const winner = firstActiveCandidate(spec)
    if (winner?.token !== token) throw conflict(spec, winner?.owner ?? 'unknown')
    return createLease(spec, filename, fd)
  } catch (error: unknown) {
    closeSync(fd)
    unlinkIfPresent(filename)
    throw error
  }
}

/** Observe a Session lease without acquiring or reclaiming anything. */
export function inspectJsonlWriteAccess(spec: JsonlWriteLeaseSpec): Promise<SessionWriteAccess> {
  validateSpec(spec)
  spec.signal?.throwIfAborted()
  const occupied = firstActiveCandidate(spec)
  return Promise.resolve(occupied === undefined
    ? { state: 'available' }
    : { state: 'in-use', owner: occupied.owner })
}

function createLease(
  spec: JsonlWriteLeaseSpec,
  filename: string,
  fd: number,
): SessionWriteLease {
  let released = false
  const heartbeat = (): void => {
    if (released) return
    try {
      touch(fd, spec)
    } catch {
      // Keep the candidate occupied when a heartbeat I/O error occurs. The PID
      // check remains the conservative recovery fence for the running writer.
    }
  }
  const timer = setInterval(heartbeat, spec.heartbeatMs)
  timer.unref()

  return {
    owner: spec.owner,
    release(): void {
      if (released) return
      released = true
      clearInterval(timer)
      try {
        const owned = fstatSync(fd)
        const current = lstatSync(filename)
        if (owned.dev === current.dev && owned.ino === current.ino) unlinkSync(filename)
      } catch (error: unknown) {
        if (!isENOENT(error)) {
          // Release is best effort during teardown; never turn a successful
          // Session flush into a failure or remove another token file.
        }
      } finally {
        closeSync(fd)
      }
    },
  }
}

function validateSpec(spec: JsonlWriteLeaseSpec): void {
  if (!Number.isSafeInteger(spec.heartbeatMs) || spec.heartbeatMs < 1) {
    throw new TypeError('jsonl write lease heartbeatMs must be a positive safe integer')
  }
  if (!Number.isSafeInteger(spec.staleAfterMs) || spec.staleAfterMs <= spec.heartbeatMs * 2) {
    throw new TypeError('jsonl write lease staleAfterMs must be greater than twice heartbeatMs')
  }
}

function firstActiveCandidate(spec: JsonlWriteLeaseSpec): LeaseCandidate | undefined {
  return readCandidates(spec)
    .filter(candidate => isActive(spec, candidate))
    .sort((left, right) => left.filename.localeCompare(right.filename))[0]
}

function readCandidates(spec: JsonlWriteLeaseSpec): LeaseCandidate[] {
  let names: string[]
  try {
    names = readdirSync(spec.directory).filter(name => TOKEN_FILENAME.test(name))
  } catch (error: unknown) {
    if (isENOENT(error)) return []
    throw error
  }
  const candidates: LeaseCandidate[] = []
  for (const name of names) {
    const filename = join(spec.directory, name)
    let mtimeMs: number
    try {
      mtimeMs = lstatSync(filename).mtimeMs
    } catch (error: unknown) {
      if (isENOENT(error)) continue
      candidates.push({ filename, token: name.slice(0, -5), owner: 'unknown', pid: undefined, valid: false, mtimeMs: Number.POSITIVE_INFINITY })
      continue
    }
    try {
      const parsed = JSON.parse(readFileSync(filename, 'utf8')) as Partial<LeaseRecord>
      if (parsed.version !== 1 || parsed.token !== name.slice(0, -5)
        || !Number.isSafeInteger(parsed.pid)
        || (parsed.owner !== 'web' && parsed.owner !== 'desktop')) {
        throw new Error('invalid lease record')
      }
      candidates.push({
        filename,
        token: parsed.token,
        owner: parsed.owner,
        pid: parsed.pid,
        valid: true,
        mtimeMs,
      })
    } catch {
      candidates.push({ filename, token: name.slice(0, -5), owner: 'unknown', pid: undefined, valid: false, mtimeMs })
    }
  }
  return candidates
}

function pruneDefinitelyDeadCandidates(spec: JsonlWriteLeaseSpec): void {
  for (const candidate of readCandidates(spec)) {
    if (!candidate.valid || candidate.pid === undefined) continue
    if (!isStale(spec, candidate)) continue
    if (pidExists(spec, candidate.pid) !== false) continue
    unlinkIfPresent(candidate.filename)
  }
}

function isActive(spec: JsonlWriteLeaseSpec, candidate: LeaseCandidate): boolean {
  if (!isStale(spec, candidate)) return true
  if (!candidate.valid || candidate.pid === undefined) return true
  return pidExists(spec, candidate.pid) !== false
}

function isStale(spec: JsonlWriteLeaseSpec, candidate: LeaseCandidate): boolean {
  const age = (spec.now?.() ?? Date.now()) - candidate.mtimeMs
  return Number.isFinite(age) && age > spec.staleAfterMs
}

function pidExists(spec: JsonlWriteLeaseSpec, pid: number): boolean | undefined {
  if (spec.pidExists !== undefined) return spec.pidExists(pid)
  try {
    process.kill(pid, 0)
    return true
  } catch (error: unknown) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH' ? false : undefined
  }
}

function touch(fd: number, spec: JsonlWriteLeaseSpec): void {
  const time = new Date(spec.now?.() ?? Date.now())
  futimesSync(fd, time, time)
}

function conflict(spec: JsonlWriteLeaseSpec, owner: SessionWriterSurface): SessionWriteLeaseConflictError {
  return new SessionWriteLeaseConflictError(spec.sessionId, owner)
}

function unlinkIfPresent(filename: string): void {
  try {
    unlinkSync(filename)
  } catch (error: unknown) {
    if (!isENOENT(error)) throw error
  }
}

function isENOENT(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === 'ENOENT'
}
