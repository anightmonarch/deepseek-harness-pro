# Agent Note: DeepSeek Harness Pro Desktop and Interactive Terminal

Status: proposed

English | [中文](2026-08-14-deepseek-harness-pro-desktop-and-tui.zh.md)

## Problem

DeepSeek Harness provides the complete Agent runtime, browser UI, profile launcher, and one-shot headless mode, but it does not provide an installable macOS desktop application. A WebUI that runs in the development repository is not yet installable outside the workspace: pnpm symlinks, peer dependencies, native modules, the Node version, and writable user data all need explicit packaged owners. DeepSeek Harness Pro must extend the complete official monorepo and Git history rather than reduce the official runtime to an external dependency and rebuild the product repository from scratch.

## Proposal

DeepSeek Harness Pro retains the official package structure, runtime semantics, and `dsh` command while wrapping the official Web profile in an incremental Electron app. The official repository remains the read-only `upstream`; product branches maintain only the desktop shell, a reusable deployment builder, branded entry points, and required monorepo registrations. Upstream updates are accepted only after runtime-closure and product acceptance checks pass, and the fork does not copy or rewrite Agent, Session, Tool, Approval, persistence, or WebUI behavior. An interactive terminal remains a product goal but does not enter design or implementation until the desktop installer passes complete acceptance.

### Product identity

- The repository and project name is `deepseek-harness-pro`.
- The desktop product name is `DeepSeek Harness Pro`.
- The first release supports Apple Silicon and macOS 13.5 or later only; it produces no Intel, Universal, Windows, or Linux desktop artifact.
- The desktop version advances independently and records the bundled dsh version and upstream commit in release provenance.

### Source topology

- `apps/desktop` owns the Electron main process, official Web child lifecycle, secure window policy, failure UI, and DMG configuration.
- A reusable deployment builder applies the official Python SDK runtime's `pnpm deploy`, hoist repair, and symlink materialization mechanisms to produce the desktop dsh runtime.
- Root TypeScript aggregates, workspace checks, dependency licensing, and build configuration add only registrations required by the desktop app and reusable builder.
- Official package sources remain the sole Agent, Session, Tool, Approval, persistence, profile, and WebUI implementations.

### Installer contents

The build first produces official package and WebUI artifacts, then computes production dependencies and required peer dependencies recursively from `@deepseek-ai/dsh`. The deployment directory materializes workspace symlinks as real files and rejects remaining symlinks, development-machine absolute paths, missing packages, wrong-architecture native modules, and absent WebUI output. Before Electron packaging, a pinned official Node 24 arm64 binary must start `dsh web` directly from that directory and serve the home page.

The Electron app's read-only Resources contain independent Node and dsh runtime directories. A target Mac needs no Node, npm, pnpm, Git checkout, or global CLI, and runtime resolution may not fall back to the development workspace or system Node.

### Startup and lifecycle

The Electron main process uses bundled Node to start `dsh web --host 127.0.0.1 --port 0`. It accepts only one complete readiness URL pointing exactly to a random `127.0.0.1` port, then creates a window and loads the existing WebUI. The window enables sandboxing and context isolation, disables Node integration and preload, and permits only the current loopback origin. External HTTP and HTTPS links open in the system browser; all other navigation, protocols, permissions, and new windows are denied.

The desktop application owns dsh and all descendants. Normal exit and every startup failure first request bounded graceful shutdown, terminate that process tree after the deadline, and wait for child exit before destroying the window. End-to-end acceptance checks that the port closes rather than treating window disappearance as proof.

### User data and credentials

The desktop fixes `DSH_HOME` under a dedicated `~/Library/Application Support/DeepSeek Harness Pro/` directory. The app bundle remains read-only, and replacement installation leaves settings, credentials, Sessions, and workspace records intact. The first release does not implicitly share this directory with the future TUI because different bundled plugin versions could rewrite each other's profile dependency links.

The official Models page and credentials capability store API keys in an owner-only `0700` directory and `0600` file. Failure UI, logs, and release provenance never include credential values, the complete environment, request bodies, or complete model responses. File permissions do not isolate same-UID tool processes; an OS Keychain provider is a separate future security enhancement.

### Failure handling

Startup advances through runtime validation, dsh launch, readiness wait, WebUI load, running, and stopping states. Every failure exposes one stable code, a concise Chinese summary, and retry, copy-redacted-diagnostics, open-log-directory, and quit actions; full stacks go only to bounded local logs. Failure and ordinary exit use the same process-tree cleanup path, and a blank window never remains as a degraded success state.

### Distribution without Developer ID

The first-release DMG uses explicit electron-builder ad-hoc signing, Hardened Runtime, and the JIT and library-validation entitlements Electron requires. `codesign --verify --deep --strict` must prove internal consistency across the app and nested executables, but the artifact has no Apple Team ID, is not notarized, and carries no stapled ticket.

Gatekeeper is expected to block the first launch of a quarantined download. The Chinese installer guide directs users only to System Settings, Privacy & Security, and Open Anyway. It never recommends removing quarantine, globally disabling Gatekeeper, or bypassing unexpected "app is damaged" or malware warnings. Managed Macs whose MDM policy forbids manual override are outside the first-release support scope.

### Release artifacts

Each release produces a DMG, SHA-256 file, and `release-provenance.json` from one clean output directory. Provenance records the product commit, upstream commit, desktop and dsh versions, Node, Electron, electron-builder, target architecture, build time, and DMG SHA-256. Release selection never picks manually among numbered output directories.

### Upstream synchronization

The official repository remains the `upstream` remote with its original history. Product code does not modify `agent-loop`, does not depend on unpublished `src/*` paths from official packages, and concentrates custom implementation in the new app and reusable builder. Every upstream synchronization regenerates the dependency closure and runs official Web/headless regression, deployment-directory smoke, Electron automation, and native installation acceptance. Conflicts are resolved by file and semantics rather than by overwriting either side wholesale.

## Alternatives considered

**An out-of-tree companion repository.** This option treats official Harness packages as the runtime and adds only Desktop and TUI adapters. It owns less code, but it does not satisfy the requirement to extend the complete official fork and cannot directly reuse and synchronize the full source tree.

**Using Electron's embedded Node.** The installer is smaller, but Electron Node is not fully equivalent to standard Node and the official Loader dependency already needs an additional internal flag on that path. Independent Node preserves official CLI process and module semantics and makes version drift a build-time check.

**Importing dsh into the Electron main process.** One process removes a child, but couples Electron, the Cordis plugin tree, and Web server lifecycles, diverges from the official entry point, and enlarges upstream adaptation.

**Keeping workspace symlinks or only configuring ASAR unpacking.** These routes still depend on development paths or packager dependency guesses and cannot prove peer dependencies and dynamic Loader imports complete. The deployed directory must run independently before Electron packaging.

**Skipping signing entirely.** electron-builder skips signing by default when no certificate exists, which can leave inconsistent nested signatures. Explicit ad-hoc signing cannot establish publisher identity, but it verifies internal consistency and fixes the required entitlements.

**Developer ID signing and Apple notarization.** This route provides an identified publisher and normal Gatekeeper launch but requires Apple Developer Program membership. The first release accepts the official Open Anyway path and does not claim that signing or notarization occurred.

**Developing the TUI concurrently.** The product forms share a runtime but have independent interaction and acceptance matrices. Parallel implementation would mix desktop packaging diagnosis with terminal behavior. TUI design, planning, and implementation begin after desktop acceptance.

## Acceptance criteria

- Git history contains the official HEAD, `upstream` can be fetched but not pushed, and product changes live on a separate development branch.
- The deployment has a complete runtime dependency graph, no symlinks or development-machine absolute paths, and only macOS arm64 Node, Electron, `.node` modules, and helpers.
- Bundled Node starts the deployed Web profile outside Electron, serves the home page, and shuts down normally.
- The packaged app uses the real official WebUI for first-run entry, API-key setup, workspace selection, Chinese conversation, tool approval and rejection, Session recovery after restart, and exit cleanup.
- Missing runtime, invalid readiness URL, startup timeout, WebUI load failure, and unexpected backend exit produce distinct stable codes, redacted diagnostics, and no remaining process.
- The ad-hoc app passes strict codesign consistency verification, the DMG passes filesystem and SHA-256 verification, and release provenance matches the artifact.
- A quarantined DMG starts through the official Open Anyway flow on a clean macOS 13.5+ Apple Silicon Mac with no Node, pnpm, source tree, or existing user data; later double-clicks need no repeated override.
- A real DeepSeek API call completes a streamed Chinese response and controlled tool call while deterministic Mock end-to-end coverage remains passing.
- Replacement installation of the next desktop version preserves settings, credentials, and Sessions, and release reports never describe the ad-hoc artifact as Developer ID signed or Apple notarized.

## Risks

Ad-hoc signing cannot prove publisher identity or provide Apple's malware scan; users must trust the download source and SHA-256 and accept the manual-override risk. Enterprise MDM can forbid that override, so support for other users excludes managed devices. The official repository is pre-release, and package, profile, and dynamic Loader imports may change; closure validation surfaces changes early but does not remove manual adaptation. Native modules may load only on delayed feature paths, so installation acceptance covers tools and subprocesses rather than only the home page. File-backed credentials exclude other OS users but not model tools running under the same UID; the first release retains that documented official limitation.
