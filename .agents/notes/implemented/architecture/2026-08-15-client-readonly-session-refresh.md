# Agent Note: Client read-only Sessions and foreground refresh

Status: implemented

English | [中文](2026-08-15-client-readonly-session-refresh.zh.md)

## Problem

The RPC can report that another surface owns a Session writer lease, but a browser client still needs to preserve history rendering while preventing prompts from crossing that boundary. Lease ownership can change while a tab is backgrounded, so a stale read-only decision must not persist forever.

## Decision

The client Session snapshot carries `writeAccess`, defaulting to `available` for compatibility. Tail history updates it; older pages do not. A `session-in-use` prompt rejection immediately makes the Session read-only. An opened Session exposes `refreshHistory()` and the public sessions service exposes `refreshForeground()`, which refreshes the list and current resident Session tail in parallel. The Web root listens to `focus` and visible `visibilitychange`, merges events in one microtask, and removes both listeners on unmount. There is no polling.

ConversationRoot gives no-workspace inert state priority, then occupied read-only state, then existing model blocks. Occupied Sessions retain their transcript and show a localized source-specific placeholder while disabling the composer.

## Alternatives considered

**Poll the lease periodically.** Rejected because it adds background traffic and timer lifecycle without improving the required foreground decision; the next interaction or focus transition can refresh the tail.

**Hide occupied history.** Rejected because both surfaces are required to share readable Sessions even when only one may write.

**Let the UI infer ownership from prompt errors only.** Rejected because a user may open an already occupied Session and never send a prompt; the tail response is the authoritative initial state.

## Consequences

A background Web tab can become writable after another owner exits without a reload, while focus and visibility events in the same transition cause one refresh. Existing fake clients that omit the optional field remain writable by default. The client still does not promise continuous cross-process updates while visible; it refreshes at the explicit foreground boundary and after a conflict response.
