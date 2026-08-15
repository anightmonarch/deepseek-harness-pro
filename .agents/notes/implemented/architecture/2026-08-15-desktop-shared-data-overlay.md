# Agent Note: Desktop shared data overlay

Status: implemented

English | [中文](2026-08-15-desktop-shared-data-overlay.zh.md)

## Problem

The Electron process previously assigned its private `DSH_HOME` to every provider, so a packaged desktop app could not see Web settings, credentials, sessions, or attachments.

## Decision

Keep the desktop runtime home, working directory, logs, and Electron `HOME` private. Pass normalized absolute shared paths through `DSH_SHARED_*` variables and apply a packaged Cordis patch that replaces only settings, credentials, JSONL sessions, and local attachments. JSONL uses the desktop writer lease owner.

The patch is a runtime resource under `runtime/dsh`, not user data. The desktop process receives its path explicitly and never derives paths inside loader expressions.

## Consequences

The desktop and WebUI read the same four data categories while retaining separate runtime residue. A session writer lease remains the single-writer guard. The standalone runtime build must include `shared-data.cordis.patch.yml`; the current checkout's official build is separately blocked by its pre-existing missing `unrun` dependency.
