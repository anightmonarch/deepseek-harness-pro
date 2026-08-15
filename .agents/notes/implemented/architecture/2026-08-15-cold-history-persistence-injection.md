# Agent Note: Cold history persistence injection

Status: implemented

English | [中文](2026-08-15-cold-history-persistence-injection.zh.md)

## Problem

The packaged desktop app could list a persisted Session after restart, but its history request failed because the API proxy read `ctx.sessionPersistence` without declaring that service in its Cordis injection list. Live Sessions masked the defect because the cold persistence branch was not used.

## Decision

Declare `sessionPersistence` alongside the API proxy's existing session services. Keep the history handler's existing optional write-access fallback for deployments that omit the persistence service; the normal Web and desktop profiles both provide it.

The packaged E2E also uses a temporary shared home, the official textarea workspace trigger, and waits for asynchronously mounted first-run dialogs to disappear. These checks exercise the same user-visible path without reading the developer's real `~/.dsh`.

## Consequences

Restarted desktop sessions load their shared JSONL history instead of degrading to an internal error. The API proxy's dependency declaration now matches its cold-read behavior.
