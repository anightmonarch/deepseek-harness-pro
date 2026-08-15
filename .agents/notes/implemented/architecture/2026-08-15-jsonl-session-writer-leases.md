# Agent Note: JSONL per-session writer leases

Status: implemented

English | [中文](2026-08-15-jsonl-session-writer-leases.zh.md)

## Problem

The Web profile and the future desktop profile read the same durable Session files. A read-only history request may safely run in either process, but concurrent preparation, repair, or append of one Session can corrupt the append-only log or make one process resume stale state.

## Decision

The JSONL persistence backend owns a per-Session writer lease under `<session-directory>/.writer-leases/`. An owner creates one randomly named `0600` candidate file with its surface (`web` or `desktop`) and PID. The candidate file's inode `mtimeMs` is the heartbeat; every 2 seconds the owner updates that inode without replacing its contents. The Coordinator acquires the lease before publishing a writable Session and retains it for the live owner. Temporary repair and ownerless append leases are released when their operation ends, and dispose releases any remaining leases before the backend closes.

A contender treats a candidate as active when its heartbeat is no older than 15 seconds, or when its PID is still present. It may reclaim a candidate only when the heartbeat is older than 15 seconds and the PID check explicitly returns absent. Unknown or malformed records, permission failures, and unknown PID states remain occupied. Concurrent candidates elect the lexicographically first token after each contender creates its own file; a losing handle removes only its own inode. `release()` compares the held descriptor's inode with the current path before unlinking, so an old handle cannot remove a replacement lease.

`SessionPersistence.writeAccess()` only observes the lease and never acquires or reclaims it. The Web bundle restates the JSONL config with the shared `$DSH_HOME/sessions` root and `owner: web`; a later desktop overlay will use the same root with `owner: desktop`. Profiles without `writeLease` keep the existing no-lease behavior and do not create lease directories.

## Alternatives considered

**One global lock for the whole session root.** Rejected because unrelated Sessions would block one another and read-only inspection would inherit a write lock's lifetime.

**A single fixed lock filename with age-based deletion.** Rejected because a paused but live process is indistinguishable from a crashed process by age alone; deleting its lock can create two writers. The PID check is therefore a required second recovery condition, and uncertain checks remain conservative.

**Rename or rewrite the lease record on every heartbeat.** Rejected because replacement changes the inode and lets an old release race with a new owner. Updating the held inode keeps release ownership explicit.

**Put ownership in Electron or the Web RPC layer.** Rejected because CLI, Web, desktop, repair, and future providers would each need a second lock protocol. The JSONL backend is the authority that can protect every durable write path.

## Consequences

Web and desktop can inspect the same Session history concurrently, while one process owns all writes for a given Session. Different Session ids remain independent. A crashed owner becomes recoverable only after both the 15-second stale threshold and an explicit missing-PID result; this favors data safety over automatic recovery when the operating system cannot determine liveness. The protocol protects participants that enable the lease configuration; an older or custom profile that writes the same JSONL root without this configuration remains outside the guarantee.

The lease files contain no Session content. The protocol is local-filesystem only, and its liveness decision is advisory to readers but authoritative before this backend's writes. The Web profile is enabled first; desktop ownership and the user-facing read-only conflict response are subsequent integration layers.
