# Agent Note: Session writer access in the RPC history surface

Status: implemented

English | [中文](2026-08-15-session-write-access-rpc.zh.md)

## Problem

Sharing Session files requires the browser and desktop clients to distinguish readable history from writable history. Returning an occupied state must not resume a cold Session, start an Agent, or turn a normal history read into a write operation.

## Decision

The RPC error vocabulary includes `session-in-use` with the Session id and writer surface (`web`, `desktop`, or `unknown`). A `SessionWriteLeaseConflictError` raised while resolving a Remote Agent maps to that error without changing the Session, Agent, or event log.

`session.history` adds `writeAccess` only to the tail page. A cold tail read observes the persistence backend after obtaining its read source; it never acquires or repairs a lease. Older pages omit the field because they do not represent the current write boundary. A Session already attached to the current process reports `available`, because its own live owner is not an external conflict. Backends or test doubles that predate the optional observation method also report `available`; an implemented observation method that fails still produces `internal`.

## Alternatives considered

**Return `internal` for lease conflicts.** Rejected because clients cannot distinguish a safe read-only state from a broken host and would either disable all history or attempt a write that is guaranteed to conflict.

**Resume the cold Session to discover ownership.** Rejected because history is explicitly Agent-free and resuming would acquire write ownership as a side effect of reading.

**Include write access on every history page.** Rejected because older pages are immutable windows and repeating current ownership there suggests a historical page is a write authorization boundary. The tail is the only page clients use for current composer state.

## Consequences

The client can render occupied history while disabling mutation controls, and it receives a stable owner for user-facing diagnostics. RPC schema and TypeScript unions reject unknown error details and keep the new field optional for existing clients. The API does not promise cross-process live-change notifications; clients must refresh the tail when they regain focus or otherwise need a current write decision.
