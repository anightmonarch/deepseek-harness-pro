# Agent Note: The packaged desktop keeps Electron and dsh runtime closures separate

Status: implemented

English | [中文](2026-08-15-desktop-runtime-closure.zh.md)

## Problem

The Electron entry is an ESM module, while the official dsh launcher and Electron's own loader contain CommonJS assumptions. A packaged app also cannot rely on workspace symlinks, development-relative WebUI files, or Electron-builder's implicit dependency copying. A successful development launch therefore does not prove that a DMG can start outside the repository.

## Decision

The desktop main process remains an ESM entry and resolves its own directory from `fileURLToPath(import.meta.url)`. The Electron package is kept external to the tsdown bundle, so Electron loads its supported runtime entry instead of a bundled CommonJS loader inside an ESM package.

The release builder places independent Node and dsh resources in the app bundle. It copies the deployed dsh dependency tree explicitly, including `node_modules`, and copies the packaged failure page to a stable `Resources/ui/failure.html` path. The packaged main process resolves only these resource paths; it does not use `__dirname`, a development workspace, or the system Node executable.

The artifact verifier checks the bundled Node executable, the dsh launcher entry, the failure page, license files, DMG contents, code-signing consistency, and release provenance. The packaged Electron E2E launches the actual arm64 app, exercises the official WebUI through a loopback mock provider, verifies redacted UI diagnostics, checks user-data permissions, closes the app's origin on exit, restores a Session after relaunch, and drives the official Read Only approval flow. A separate opt-in real-provider journey skips when no API key is available.

## Alternatives considered

**Use `__dirname` in the bundled main process.** Rejected because the packaged entry is ESM and Node does not define the CommonJS global there. The ESM URL conversion works in source and packaged execution without changing the package module type.

**Bundle Electron into the main-process output.** Rejected because it embeds Electron's CommonJS loader into an ESM application and can produce the observed `__dirname is not defined` failure. Keeping Electron external lets the Electron runtime provide its supported module boundary.

**Copy the deployed dsh directory as one extra resource.** Rejected because Electron-builder can omit nested `node_modules` when copying a source-root directory. The build declares the deployed directory and its `node_modules` as separate resources and verifies the resulting launcher entry.

**Resolve the failure page relative to the source module.** Rejected for packaged execution because the page is not inside the app's JavaScript directory after packaging. The app uses the explicit read-only resource path in packaged mode and the source build path in development mode.

## Consequences

The DMG contains a larger self-contained runtime and must be rebuilt when the official dsh dependency graph changes. Artifact verification is stricter and fails when a runtime entry or failure page is absent instead of allowing a blank or misleading startup failure. Provenance accepts the build's product commit when it remains reachable from local Git refs, so a later documentation-only commit does not invalidate the artifact. The deterministic E2E uses a mock provider; real-provider and clean-machine Gatekeeper acceptance remain separate operator checks and are not implied by the local test.
