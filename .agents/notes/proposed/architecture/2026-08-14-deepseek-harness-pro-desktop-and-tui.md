# Agent Note: DeepSeek Harness Pro Desktop and Interactive Terminal

Status: proposed

English | [中文](2026-08-14-deepseek-harness-pro-desktop-and-tui.zh.md)

## Problem

DeepSeek Harness provides the complete Agent runtime, browser UI, profile launcher, and one-shot headless mode, but it does not provide an installable macOS desktop application or a persistent interactive terminal comparable to Claude Code. DeepSeek Harness Pro must extend the complete official monorepo and Git history rather than reduce the official runtime to an external dependency and rebuild the product repository from scratch.

## Proposal

DeepSeek Harness Pro retains the official package structure, runtime semantics, and `dsh` command while adding two product forms through incremental packages, apps, and profiles. The official repository remains the read-only `upstream`; product branches maintain only the desktop app, TUI, branded entry points, and required monorepo registrations. Upstream updates are accepted only after tests pass, and the fork does not copy or rewrite Agent, Session, Tool, Approval, persistence, or Web UI behavior.

### Product identity

- The repository and project name is `deepseek-harness-pro`.
- The desktop product name is `DeepSeek Harness Pro`.
- The new terminal command is `dsh-pro`; the official `dsh` command and its existing arguments remain compatible.
- Running `dsh-pro` without arguments starts the TUI, while `dsh --profile tui` exposes the same runtime entry point.

### Source topology

- `packages/bundle/tui` adds the `@deepseek-ai/dsh-tui` bundle and reuses the official base profile's Agent, Session, model, tool, approval, command, permission, and persistence services.
- `apps/desktop` adds the Electron main process, official Web child-process lifecycle, secure window policy, and installer configuration.
- `apps/cli` adds only the `dsh-pro` bin, TUI profile template, and required dependency without changing existing `dsh` behavior.
- Root TypeScript aggregates, workspace checks, dependency licensing, and build configuration add only the registrations required by the new package and app.

### Desktop application

The Electron main process starts the same checkout's built `dsh web --host 127.0.0.1 --port 0` as a child process and loads the existing Web UI after parsing the official readiness URL. The window disables Node integration, enables context isolation and sandboxing, and allows navigation only within the current loopback origin. External HTTPS links open in the system browser; every other new window, permission, and protocol is denied.

The desktop application owns that `dsh web` process and its descendants. Ordinary exit begins bounded graceful shutdown and terminates only the owned process tree after timeout. Startup failures render a local static Chinese error page without exposing secrets, the complete environment, or unbounded logs. This release builds and accepts a macOS arm64 DMG. macOS x64 support requires native runtime evidence, and Windows Desktop is outside this release.

### Interactive terminal

The TUI is a Cordis function plugin layered over the base profile and does not reconstruct the control plane through incomplete external JSON-RPC. It creates or resumes Agents through public services, merges the Session history snapshot with live `session/event` records by `seq`, executes Slash Commands through the official command registry, and directly handles the approval waterfall and user-questions provider.

Ink `5.2.1` uses the repository's existing React 18 installation, avoiding a browser-wide React upgrade. The terminal supports streamed Assistant and Reasoning output, tool calls and results, approval and rejection, user questions, `/help`, `/clear`, `/compact`, `/model`, `/exit`, Ctrl+C interruption, session resume, and the current directory workspace. Unknown Slash Commands fail explicitly and never become model prompts. Shutdown cancels active work, waits for idle, flushes the Session, disposes the Agent, and then restores terminal state.

### Upstream synchronization

The official repository remains the `upstream` remote with its original history. Product code does not modify `agent-loop`, does not depend on unpublished `src/*` paths from official packages, and concentrates custom implementation in new directories. Every upstream synchronization must pass TUI, Desktop, official Web/headless regression, and native platform acceptance. Conflicts are resolved by file and semantics rather than by overwriting either side wholesale.

### Implementation plan

1. Update repository rules and branded entry points first, recording fork-owned packages/apps, `dsh-pro`, and upstream synchronization constraints without changing runtime behavior.
2. Add the TUI local event model, lossless Session subscription, deferred approval/question replies, terminal reducer, and Ink components through test-driven development, then compose the `@deepseek-ai/dsh-tui` bundle.
3. Add the TUI profile template and `dsh-pro` bin to `apps/cli`, then use a pseudo-terminal to verify streaming, tools, approval, interruption, commands, exit, and resume.
4. Add Electron readiness parsing, child-process lifecycle, navigation policy, error page, and main-process composition through test-driven development, then configure macOS DMG packaging.
5. Drive the real Harness through the official keyless mock LLM and complete file-edit approval/rejection flows for CLI and Desktop, including proof that owned child processes do not remain after exit.
6. Build, launch, and complete end-to-end acceptance for the macOS arm64 Desktop and CLI locally. macOS x64 and Windows Desktop are not completion conditions for this release. Any new or modified CI/CD workflow requires separate user authorization.

## Alternatives considered

**An out-of-tree companion repository.** This option treats official Harness packages as the runtime and adds only Desktop and TUI adapters. It owns less code, but it does not satisfy the requirement to extend the complete official fork and cannot directly reuse and synchronize the full source tree.

**Forking and rewriting the existing Web and CLI applications.** This duplicates working product surfaces, enlarges upstream conflicts, and creates two Agent interaction semantics. New apps, bundles, and bins provide the required behavior without replacing existing entry points.

**Driving the TUI through external JSON-RPC.** The current protocol does not independently cover complete cancellation, shutdown, and server-originated human interaction. An in-process plugin uses the official public services and preserves the same semantics as the Web application.

**Upgrading to React 19 for the newest Ink.** This forces a repository-wide browser dependency upgrade for a terminal-only need. Ink 5 covers the required terminal behavior and remains compatible with React 18.

## Acceptance criteria

- Git history contains the official HEAD, `upstream` can be fetched but not pushed, and product changes live on a separate development branch.
- Existing `dsh` Web, headless, plugin, and profile behavior remains passing; `dsh-pro` and `dsh --profile tui` start the same TUI.
- The TUI uses real official Agent, Session, Tool, Approval, and Command services for persistent conversation, approval/rejection, Slash Commands, interruption, and resume.
- Electron loads the repository-built existing Web UI, remains confined to its dynamic loopback origin, and leaves no owned Harness child process after exit.
- The macOS arm64 Desktop artifact and installed CLI pass launch and a complete keyless file-edit end-to-end test.
- README and verification reports distinguish locally verified, native-runner verified, build-only, and unaccepted states.

## Risks

The official repository is pre-release, so upstream package, profile, and event types may change incompatibly and still require manual fork adaptation and complete regression. Electron packaging must include Web frontend artifacts, CLI runtime dependencies, and native modules; incorrect ASAR or pnpm symlink handling can make development work while installers fail. TUI approvals and user questions are asynchronous lifecycles; cancellation, exit, or invalidation must remove pending state before settling each Promise to prevent late answers, terminal hangs, or implicit approval. This release has no Windows Desktop runtime evidence, so documentation and artifacts must not imply Windows App support.
